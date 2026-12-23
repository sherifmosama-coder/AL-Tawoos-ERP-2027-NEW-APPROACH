/**
 * Pure Ledger & Reconciliation Helpers for Partner Statements (#party_statements)
 *
 * Ensures single-source-of-truth parity with:
 * - Trial Balance sub-ledgers (`2020101`/`2020102` AP, `1020407` Supplier Advances,
 *   `1020301` AR, `2020205` Customer Advances)
 * - #dues_tracking unlinked / in-advance pools
 * - Zero double-counting of approved GRNs (`goods_receipts` vs `JE-${grnId}`)
 * - Clean exclusion of `pending_approval`, `rejected`, `cancelled` from posted running balance
 */

import { round2 } from './duesSyncHelpers.js';

const RECLASS_SOURCE_TYPES = new Set([
  'dues_settlement',
  'client_settlement',
  'client_advance_settlement',
  'client_advance_reclass',
]);

function extractDateStr(val) {
  if (!val) return '';
  if (typeof val === 'string') return val.slice(0, 10);
  if (typeof val?.seconds === 'number') {
    return new Date(val.seconds * 1000).toISOString().slice(0, 10);
  }
  return '';
}

function resolveSupplierTaxMeta(docObj, isReturn, fallbackDate) {
  let taxDocType = null;
  let taxDocNumber = '';
  let taxDocDate = '';

  if (isReturn) {
    if (docObj.creditNoteNumber) {
      taxDocType = 'credit_note';
      taxDocNumber = docObj.creditNoteNumber;
      taxDocDate = docObj.creditNoteDate || fallbackDate;
    } else if (docObj.debitNoteNumber) {
      taxDocType = 'debit_note';
      taxDocNumber = docObj.debitNoteNumber;
      taxDocDate = docObj.debitNoteDate || fallbackDate;
    } else if (docObj.taxInvoiceNumber) {
      taxDocType = 'credit_note';
      taxDocNumber = docObj.taxInvoiceNumber;
      taxDocDate = docObj.taxInvoiceDate || fallbackDate;
    }
  } else {
    if (docObj.taxInvoiceNumber) {
      taxDocType = 'invoice';
      taxDocNumber = docObj.taxInvoiceNumber;
      taxDocDate = docObj.taxInvoiceDate || fallbackDate;
    } else if (docObj.creditNoteNumber) {
      taxDocType = 'credit_note';
      taxDocNumber = docObj.creditNoteNumber;
      taxDocDate = docObj.creditNoteDate || fallbackDate;
    } else if (docObj.debitNoteNumber) {
      taxDocType = 'debit_note';
      taxDocNumber = docObj.debitNoteNumber;
      taxDocDate = docObj.debitNoteDate || fallbackDate;
    }
  }
  return { taxDocType, taxDocNumber, taxDocDate };
}

function resolveCashTaxMeta(tx, fallbackDate) {
  let taxDocType = null;
  let taxDocNumber = '';
  let taxDocDate = '';

  if (tx.creditNoteNumber || tx.taxDetails?.creditNoteNumber) {
    taxDocType = 'credit_note';
    taxDocNumber = tx.creditNoteNumber || tx.taxDetails?.creditNoteNumber;
    taxDocDate = tx.creditNoteDate || tx.taxDetails?.creditNoteDate || fallbackDate;
  } else if (tx.debitNoteNumber || tx.taxDetails?.debitNoteNumber) {
    taxDocType = 'debit_note';
    taxDocNumber = tx.debitNoteNumber || tx.taxDetails?.debitNoteNumber;
    taxDocDate = tx.debitNoteDate || tx.taxDetails?.debitNoteDate || fallbackDate;
  } else if (tx.taxInvoiceNumber || tx.taxDetails?.invoiceNumber || tx.taxDetails?.taxInvoiceNumber) {
    taxDocType = 'invoice';
    taxDocNumber = tx.taxInvoiceNumber || tx.taxDetails?.invoiceNumber || tx.taxDetails?.taxInvoiceNumber;
    taxDocDate = tx.taxInvoiceDate || tx.taxDetails?.invoiceDate || fallbackDate;
  }
  return { taxDocType, taxDocNumber, taxDocDate };
}

function resolveJeTaxMeta(je, partyType, formatClientSerial, fallbackDate) {
  let taxDocType = null;
  let taxDocNumber = '';
  let taxDocDate = '';
  const refLower = String(je.referenceNumber || '').toLowerCase();

  if (je.creditNoteNumber || refLower.includes('cn-') || refLower.includes('دائن') || refLower.includes('خصم')) {
    taxDocType = 'credit_note';
    taxDocNumber = je.creditNoteNumber || je.referenceNumber;
    taxDocDate = je.creditNoteDate || fallbackDate;
  } else if (je.debitNoteNumber || refLower.includes('dn-') || refLower.includes('مدين') || refLower.includes('إضافة')) {
    taxDocType = 'debit_note';
    taxDocNumber = je.debitNoteNumber || je.referenceNumber;
    taxDocDate = je.debitNoteDate || fallbackDate;
  } else if (
    je.taxInvoiceNumber ||
    je.invoiceNumber ||
    (partyType === 'client' && je.serialNo) ||
    refLower.includes('inv-') ||
    refLower.includes('فاتورة')
  ) {
    const isDnDoc = partyType === 'client' && je.docType === 'DeliveryNote';
    if (!isDnDoc || je.isTaxOfficial) {
      taxDocType = 'invoice';
      taxDocNumber =
        je.taxInvoiceNumber ||
        je.invoiceNumber ||
        (je.serialNo && formatClientSerial ? formatClientSerial(je.serialNo, je.docType) : je.referenceNumber);
      taxDocDate = je.taxInvoiceDate || fallbackDate;
    }
  }
  return { taxDocType, taxDocNumber, taxDocDate };
}

/**
 * Builds posted statement ledger rows (`transactions`) and unposted/pending rows (`pendingItems`)
 * for a Supplier or Client across Operational, Cash Safe, Bank, and GL collections.
 */
export function buildPartnerStatementData({
  partyType = 'supplier',
  partyId = '',
  partyName = '',
  partyAliasSet = new Set(),
  accountScope = 'combined', // 'combined' | 'control' | 'advances'
  goodsReceipts = [],
  cashTransactions = [],
  journalEntries = [],
  bankTransactions = [],
  accountingLinks = {},
  isAr = true,
  formatClientSerial = null,
}) {
  if (!partyId) {
    return { transactions: [], pendingItems: [] };
  }

  const supApCode =
    String(accountingLinks?.suppliersAccount?.primaryCode || accountingLinks?.suppliersAccount?.code || '2020101').trim();
  const supAdvCode =
    String(accountingLinks?.supplierAdvancesAccount?.primaryCode || accountingLinks?.supplierAdvancesAccount?.code || '1020407').trim();
  const clientsCode =
    String(accountingLinks?.clientsAccount?.primaryCode || accountingLinks?.clientsAccount?.code || '1020301').trim();
  const cliAdvCode =
    String(accountingLinks?.customerAdvancesAccount?.primaryCode || accountingLinks?.customerAdvancesAccount?.code || '2020205').trim();

  const supControlCodes = new Set([supApCode, '2020101', '2020102', '2020103']);
  const cliControlCodes = new Set([clientsCode, '1020301', '1020302']);

  const doesGlMatchScope = (glCode) => {
    const code = String(glCode || '').trim();
    if (accountScope === 'combined') return true;
    if (partyType === 'supplier') {
      if (accountScope === 'advances') return code === supAdvCode;
      return supControlCodes.has(code) || !code;
    }
    if (accountScope === 'advances') return code === cliAdvCode;
    return cliControlCodes.has(code) || !code;
  };

  const items = [];
  const pendingItems = [];
  const bankTxById = new Map((bankTransactions || []).map((b) => [b.id, b]));

  const formatPaymentVoucherLabel = (je, fallbackLabel) => {
    const linkedBankTx = bankTxById.get(je.sourceDocId);
    const dueDate = String(
      linkedBankTx?.chequeDueDate ||
        linkedBankTx?.expectedValueDate ||
        linkedBankTx?.valueDate ||
        je.chequeDueDate ||
        ''
    ).trim();
    let label = (isAr ? je.docLabelAr : (je.docLabelEn || je.docLabelAr)) || fallbackLabel || '';
    if (label.includes('(أوراق دفع)') || label.includes('(أوراق قبض)')) {
      label = label
        .replace(/\(أوراق دفع\)|\(أوراق قبض\)/g, dueDate ? `(استحقاق ${dueDate})` : '')
        .replace(/\s{2,}/g, ' ')
        .trim();
    }
    if (label.includes('(Notes Payable)') || label.includes('(Notes Receivable)')) {
      label = label
        .replace(/\(Notes Payable\)|\(Notes Receivable\)/g, dueDate ? `(Due ${dueDate})` : '')
        .replace(/\s{2,}/g, ' ')
        .trim();
    }
    return label;
  };

  if (partyType === 'supplier') {
    const grnById = new Map((goodsReceipts || []).map((g) => [g.id, g]));
    // Track GRNs already represented by an approved JE (`JE-${grnId}`) to prevent 2x double counting
    const jeCoveredGrnIds = new Set();
    (journalEntries || []).forEach((je) => {
      if (je.sourceDocType === 'goods_receipt' || je.sourceDocType === 'supplier_return') {
        const sid = String(je.sourceDocId || je.id?.replace(/^JE-/, '') || '').trim();
        if (sid) jeCoveredGrnIds.add(sid);
      }
    });

    // 1. Legacy/Un-journaled Goods Receipts (skip draft/pending and skip any GRN already in journal_entries)
    if (accountScope !== 'advances') {
      (goodsReceipts || []).forEach((grn) => {
        const matchesSupplier =
          grn.supplierId === partyId ||
          (partyName && (grn.supplierName === partyName || grn.supplierNameAr === partyName));
        if (!matchesSupplier) return;

        const st = String(grn.status || '').toLowerCase();
        const isCancelled = st === 'cancelled' || st === 'rejected';
        const isReversed = Boolean(grn.isReversed) || st === 'reversed';
        if (grn.isOpeningBalance || grn.docType === 'opening_balance_bill') return; // Represented by JE-OB-SUPPLIERS (prevent 2x double-count)
        const isApproved = st === 'approved';
        if (!isApproved && !isCancelled && !isReversed) return; // skip drafts / pending inspection
        if (jeCoveredGrnIds.has(grn.id)) return; // Prevent double-counting with JE-${grn.id}

        const isReturn = grn.docType === 'return' || grn.id?.startsWith('RTN');
        const amount = Number(grn.financials?.totalNetWithTax ?? grn.financials?.netPayable ?? grn.financials?.grandTotal ?? 0);
        const debit = isReturn ? amount : 0;
        const credit = isReturn ? 0 : amount;
        const date = grn.receiptDate || extractDateStr(grn.createdAt);
        const { taxDocType, taxDocNumber, taxDocDate } = resolveSupplierTaxMeta(grn, isReturn, date);

        items.push({
          id: grn.id,
          sourceDocType: 'grn',
          glCode: supApCode,
          typeLabel: isReturn ? (isAr ? 'مرتجع بضاعة' : 'Goods Return') : (isAr ? 'إذن استلام بضاعة' : 'Goods Receipt'),
          docNo: grn.id,
          reference: grn.poId || grn.supplierDeliveryNote || '—',
          date,
          createdAt: date,
          description: grn.notes || (isReturn ? `مرتجع بضاعة إلى المورد ${partyName}` : `توريد بضاعة بموجب إذن الاستلام ${grn.id}`),
          taxDocType,
          taxDocNumber,
          taxDocDate,
          etaPortalRegistered: Boolean(grn.etaPortalRegistered),
          taxInvoiceNo: taxDocNumber,
          isTaxOfficial: Boolean(grn.isTaxOfficial || taxDocNumber),
          isReturn: Boolean(isReturn),
          supplierDeliveryNote: String(grn.supplierDeliveryNote || '').trim(),
          debit,
          credit,
          status: isReversed ? 'reversed' : isCancelled ? 'cancelled' : 'approved',
          isReversed: isReversed || isCancelled,
          reversalReason: grn.reversalReason || '',
          raw: grn,
        });
      });
    }

    // 2. Cash Transactions (posted only in ledger; pending_approval into pendingItems)
    (cashTransactions || []).forEach((tx) => {
      if (tx.linkedBankTxId && String(tx.subAccountId || '').startsWith('BANK-')) return;
      const matchesSupplier =
        tx.subAccountId === partyId ||
        (partyName && tx.subAccountName === partyName) ||
        tx.supplierAllocation?.supplierId === partyId ||
        tx.supplierId === partyId;
      if (!matchesSupplier) return;

      const st = String(tx.status || '').toLowerCase();
      const amt = Number(tx.amountInEGP || tx.amount || 0);
      const isOutflow = tx.direction === 'out' || tx.type === 'disbursement';
      const date = tx.date || extractDateStr(tx.createdAt);
      const glCode = String(tx.mainAccount || supApCode).trim();
      const isAdvGl = glCode === supAdvCode;

      if (st === 'draft') {
        return;
      }
      if (st === 'pending_approval') {
        if (doesGlMatchScope(glCode)) {
          pendingItems.push({
            uid: `cash-${tx.id}`,
            id: tx.id,
            channel: 'cash_voucher',
            date,
            amount: amt,
            direction: isOutflow ? 'out' : 'in',
            accountLabel: tx.safeNameAr || tx.safeId || '',
            glCode,
            isAdvanceGl: isAdvGl,
            status: 'pending_approval',
            description: tx.description || '',
            raw: tx,
          });
        }
        return;
      }

      if (!doesGlMatchScope(glCode)) return;

      const isRev =
        st === 'reversed' ||
        st === 'rejected' ||
        st === 'cancelled' ||
        tx.isReversed === true ||
        String(tx.id || '').startsWith('REV-');

      const debit = isOutflow ? amt : 0;
      const credit = isOutflow ? 0 : amt;
      const { taxDocType, taxDocNumber, taxDocDate } = resolveCashTaxMeta(tx, date);

      items.push({
        id: tx.id,
        sourceDocType: 'disbursement',
        glCode,
        isAdvanceGl: isAdvGl,
        typeLabel: isAdvGl
          ? (isAr ? `دفعة مقدمة للمورد (${supAdvCode})` : `Supplier Advance (${supAdvCode})`)
          : (tx.typeAr || (isOutflow ? (isAr ? 'سند صرف نقدية' : 'Cash Disbursement') : (isAr ? 'سند تحصيل نقدية' : 'Cash Receipt'))),
        docNo: tx.voucherNumber || tx.id,
        reference: tx.referenceNumber || tx.id,
        date,
        createdAt: tx.createdAt || date,
        description: tx.description || `${tx.typeAr || ''} - ${partyName}`,
        taxDocType,
        taxDocNumber,
        taxDocDate,
        etaPortalRegistered: Boolean(tx.etaPortalRegistered || tx.taxDetails?.etaPortalRegistered),
        taxInvoiceNo: taxDocNumber,
        isTaxOfficial: tx.taxDocumentType === 'taxable' || tx.isTaxOfficial === true || Boolean(taxDocNumber),
        isPaymentDoc: true,
        paymentVoucherType: isAdvGl
          ? (isAr ? `دفعة مقدمة للمورد (${supAdvCode})` : `Supplier Advance (${supAdvCode})`)
          : (tx.typeAr || (isOutflow ? (isAr ? 'سند صرف نقدية' : 'Cash Disbursement') : (isAr ? 'سند تحصيل نقدية' : 'Cash Receipt'))),
        paymentVoucherNo: String(tx.voucherNumber || tx.docNo || tx.id || '').trim(),
        debit,
        credit,
        status: isRev ? 'reversed' : st || 'posted',
        isReversed: isRev,
        reversalReason: tx.reversalReason || '',
        raw: tx,
      });
    });

    // 3. Bank Transactions without active Notes Transit JE (not_yet / expected) -> pendingItems
    (bankTransactions || []).forEach((btx) => {
      if (btx.isDeleted || btx.parentTxId) return;
      if (btx.partnerType !== 'supplier' || btx.partnerId !== partyId) return;
      const st = String(btx.status || '').toLowerCase();
      if (st !== 'not_yet' && st !== 'expected') return;
      // Only `not_yet` creates JE-BNK-...-TRANSIT; `expected` is strictly non-binding (0 GL)
      if (st === 'not_yet' && btx.useNotesTransit && (btx.tranxType === 'cheque_out' || btx.tranxType === 'cheque_in')) {
        return; // Already represented in journal_entries via JE-BNK-...-TRANSIT
      }
      const glCode = String(btx.counterAccountCode || supApCode).trim();
      if (!doesGlMatchScope(glCode)) return;
      const amt = round2(Math.max(Number(btx.credit) || 0, Number(btx.debit) || 0));
      pendingItems.push({
        uid: `bank-${btx.id}`,
        id: btx.id,
        channel: btx.tranxType === 'cheque_out' ? 'bank_cheque' : 'bank_transfer',
        date: btx.chequeDueDate || btx.expectedValueDate || btx.postingDate || '',
        amount: amt,
        direction: Number(btx.credit) > 0 ? 'out' : 'in',
        accountLabel: btx.bankAccountNameAr || btx.bankAccountId || '',
        ref: btx.chequeSerial || btx.refNumber || btx.id,
        glCode,
        isAdvanceGl: glCode === supAdvCode,
        status: st,
        isForecast: st === 'expected',
        description: btx.description || '',
        raw: btx,
      });
    });

    // 4. Journal Entries (GRNs, Returns, Bank Done/Transit, Reclassifications, Manual Adjustments)
    (journalEntries || []).forEach((je) => {
      const matchesSupplier =
        je.subLedgerId === partyId ||
        je.supplierId === partyId ||
        (partyName && (je.subLedgerName === partyName || je.supplierName === partyName)) ||
        (je.lines || []).some((l) => l.subledgerId === partyId || (partyName && l.subledgerName === partyName));
      if (!matchesSupplier) return;

      const isReclassJe =
        RECLASS_SOURCE_TYPES.has(String(je.sourceDocType || '')) ||
        String(je.id || '').startsWith('JE-SUP-ALLOC-') ||
        (je.sourceDocType === 'reversal' && String(je.originalEntryId || '').startsWith('JE-SUP-ALLOC-'));

      if (accountScope === 'combined' && isReclassJe) {
        // Internal reclassification (1020407 <-> 2020101) nets to 0 in combined partner view
        return;
      }

      let debit = 0;
      let credit = 0;
      let matchedAnyLine = false;
      const matchedGlCodes = new Set();

      (je.lines || []).forEach((l) => {
        const lineSubId = String(l.subledgerId || '').trim();
        const isPartnerLine =
          lineSubId === partyId ||
          (partyName && l.subledgerName && partyAliasSet.has(String(l.subledgerName).trim())) ||
          (!lineSubId && (l.accountCode === supApCode || l.accountCode === '2020102' || l.accountCode === supAdvCode));
        if (!isPartnerLine) return;
        if (!doesGlMatchScope(l.accountCode)) return;
        matchedAnyLine = true;
        if (l.accountCode) matchedGlCodes.add(String(l.accountCode).trim());
        debit += Number(l.debit) || 0;
        credit += Number(l.credit) || 0;
      });

      if (!matchedAnyLine) return;
      if (debit === 0 && credit === 0 && accountScope === 'combined') {
        debit = Number(je.totalDebit) || 0;
        credit = Number(je.totalCredit) || 0;
      }

      const isRev = je.status === 'reversed' || je.id?.startsWith('JE-REV-');
      const date = je.entryDate || extractDateStr(je.createdAt);
      const { taxDocType, taxDocNumber, taxDocDate } = resolveJeTaxMeta(je, 'supplier', formatClientSerial, date);
      const isGrnJe = je.sourceDocType === 'goods_receipt';
      const isRtnJe = je.sourceDocType === 'supplier_return';

      let typeLabel = isRev ? (isAr ? 'قيد عكسي وتسوية' : 'Reversal Journal') : (isAr ? 'قيد تسوية ومشتريات' : 'Journal Entry');
      if (!isRev) {
        if (je.originType === 'opening_balance' || String(je.id || '').startsWith('JE-OB-')) {
          typeLabel = isAr ? 'رصيد افتتاحي' : 'Opening Balance';
        } else if (isGrnJe) typeLabel = isAr ? 'إذن استلام بضاعة' : 'Goods Receipt';
        else if (isRtnJe) typeLabel = isAr ? 'مرتجع بضاعة' : 'Goods Return';
        else if (je.sourceDocType === 'bank_transaction') {
          typeLabel = matchedGlCodes.has(supAdvCode)
            ? (isAr ? `سداد بنكي مقدم (${supAdvCode})` : `Bank Advance (${supAdvCode})`)
            : (isAr ? 'حركة بنكية للمورد' : 'Bank Supplier Payment');
        } else if (isReclassJe) {
          typeLabel = isAr ? 'تسوية دفعة مقدمة على استلامات' : 'Advance Reclassification';
        }
      }

      const isBankJe = je.sourceDocType === 'bank_transaction';
      const linkedGrn = isGrnJe || isRtnJe ? grnById.get(je.sourceDocId) : null;
      const supplierDeliveryNote = isGrnJe || isRtnJe
        ? String(je.supplierDeliveryNote || linkedGrn?.supplierDeliveryNote || '').trim()
        : '';

      items.push({
        id: je.id,
        sourceDocType: isGrnJe || isRtnJe ? 'grn' : 'journal',
        glCode: Array.from(matchedGlCodes)[0] || '',
        isAdvanceGl: matchedGlCodes.has(supAdvCode),
        typeLabel,
        docNo: je.entryNumber || je.id,
        reference: je.sourceDocId || je.referenceNumber || je.id,
        date,
        createdAt: je.createdAt || date,
        description: (isAr ? je.descriptionAr : (je.descriptionEn || je.descriptionAr)) || je.description || `قيد يومية - ${partyName}`,
        taxDocType,
        taxDocNumber,
        taxDocDate,
        etaPortalRegistered: Boolean(je.etaPortalRegistered),
        taxInvoiceNo: taxDocNumber,
        isTaxOfficial: Boolean(je.isTaxOfficial || taxDocNumber),
        isReturn: Boolean(isRtnJe),
        supplierDeliveryNote,
        isPaymentDoc: isBankJe,
        paymentVoucherType: isBankJe
          ? formatPaymentVoucherLabel(je, typeLabel)
          : '',
        paymentVoucherNo: isBankJe
          ? String(je.referenceNumber || je.chequeNumber || je.sourceDocId || je.entryNumber || je.id || '').trim()
          : '',
        debit,
        credit,
        status: isRev ? 'reversed' : je.status || 'posted',
        isReversed: isRev,
        reversalReason: je.reversalReason || '',
        raw: je,
      });
    });
  } else {
    // CLIENTS STREAM
    // 1. Cash Collections / Refunds (posted only in ledger; pending_approval into pendingItems)
    (cashTransactions || []).forEach((tx) => {
      if (tx.linkedBankTxId && String(tx.subAccountId || '').startsWith('BANK-')) return;
      const matchesClient =
        tx.subAccountId === partyId ||
        (tx.subAccountName && partyAliasSet.has(String(tx.subAccountName).trim())) ||
        tx.clientAllocation?.clientId === partyId ||
        tx.clientId === partyId;
      if (!matchesClient) return;

      const st = String(tx.status || '').toLowerCase();
      const amt = Number(tx.amountInEGP || tx.amount || 0);
      const isInflow = tx.direction === 'in' || tx.type === 'collection';
      const date = tx.date || extractDateStr(tx.createdAt);
      const isAdvanceReceipt = tx.clientAllocation?.mode === 'advance' || String(tx.mainAccount || '').trim() === cliAdvCode;
      const glCode = isAdvanceReceipt ? cliAdvCode : String(tx.mainAccount || clientsCode).trim();

      if (st === 'draft') {
        return;
      }
      if (st === 'pending_approval') {
        if (doesGlMatchScope(glCode)) {
          pendingItems.push({
            uid: `cash-${tx.id}`,
            id: tx.id,
            channel: 'cash_voucher',
            date,
            amount: amt,
            direction: isInflow ? 'in' : 'out',
            accountLabel: tx.safeNameAr || tx.safeId || '',
            glCode,
            isAdvanceGl: isAdvanceReceipt,
            status: 'pending_approval',
            description: tx.description || '',
            raw: tx,
          });
        }
        return;
      }

      if (!doesGlMatchScope(glCode)) return;

      const isRev =
        st === 'reversed' ||
        st === 'rejected' ||
        st === 'cancelled' ||
        tx.isReversed === true ||
        String(tx.id || '').startsWith('REV-');

      const debit = isInflow ? 0 : amt;
      const credit = isInflow ? amt : 0;
      const { taxDocType, taxDocNumber, taxDocDate } = resolveCashTaxMeta(tx, date);

      items.push({
        id: tx.id,
        sourceDocType: 'collection',
        glCode,
        isAdvanceGl: isAdvanceReceipt,
        typeLabel: isAdvanceReceipt
          ? (isAr ? `دفعة مقدمة من عميل (${cliAdvCode})` : `Customer Advance (${cliAdvCode})`)
          : (tx.typeAr || (isInflow ? (isAr ? 'سند تحصيل نقدية' : 'Cash Receipt') : (isAr ? 'سند صرف نقدية' : 'Cash Disbursement'))),
        docNo: tx.voucherNumber || tx.id,
        reference: tx.referenceNumber || tx.id,
        date,
        createdAt: tx.createdAt || date,
        description: tx.description || `${tx.typeAr || ''} - ${partyName}`,
        taxDocType,
        taxDocNumber,
        taxDocDate,
        etaPortalRegistered: Boolean(tx.etaPortalRegistered || tx.taxDetails?.etaPortalRegistered),
        taxInvoiceNo: taxDocNumber,
        isTaxOfficial: tx.taxDocumentType === 'taxable' || tx.isTaxOfficial === true || Boolean(taxDocNumber),
        isPaymentDoc: true,
        paymentVoucherType: isAdvanceReceipt
          ? (isAr ? `دفعة مقدمة من عميل (${cliAdvCode})` : `Customer Advance (${cliAdvCode})`)
          : (tx.typeAr || (isInflow ? (isAr ? 'سند تحصيل نقدية' : 'Cash Receipt') : (isAr ? 'سند صرف نقدية' : 'Cash Disbursement'))),
        paymentVoucherNo: String(tx.voucherNumber || tx.docNo || tx.id || '').trim(),
        debit,
        credit,
        status: isRev ? 'reversed' : st || 'posted',
        isReversed: isRev,
        reversalReason: tx.reversalReason || '',
        raw: tx,
      });
    });

    // 2. Bank Transactions without active Notes Transit JE (not_yet / expected) -> pendingItems
    (bankTransactions || []).forEach((btx) => {
      if (btx.isDeleted || btx.parentTxId) return;
      if (btx.partnerType !== 'client' || (btx.partnerId !== partyId && btx.clientAllocation?.clientId !== partyId)) return;
      const st = String(btx.status || '').toLowerCase();
      if (st !== 'not_yet' && st !== 'expected') return;
      // Only `not_yet` creates JE-BNK-...-TRANSIT; `expected` is strictly non-binding (0 GL)
      if (st === 'not_yet' && btx.useNotesTransit && (btx.tranxType === 'cheque_in' || btx.tranxType === 'cheque_out')) {
        return;
      }
      const glCode = String(btx.counterAccountCode || clientsCode).trim();
      if (!doesGlMatchScope(glCode)) return;
      const amt = round2(Math.max(Number(btx.debit) || 0, Number(btx.credit) || 0));
      pendingItems.push({
        uid: `bank-${btx.id}`,
        id: btx.id,
        channel: btx.tranxType === 'cheque_in' ? 'bank_cheque' : 'bank_transfer',
        date: btx.chequeDueDate || btx.expectedValueDate || btx.postingDate || '',
        amount: amt,
        direction: Number(btx.debit) > 0 ? 'in' : 'out',
        accountLabel: btx.bankAccountNameAr || btx.bankAccountId || '',
        ref: btx.chequeSerial || btx.refNumber || btx.id,
        glCode,
        isAdvanceGl: glCode === cliAdvCode,
        status: st,
        isForecast: st === 'expected',
        description: btx.description || '',
        raw: btx,
      });
    });

    // 3. Journal Entries (Invoices, Credit Notes, Bank Done/Transit, Reclassifications, Adjustments)
    (journalEntries || []).forEach((je) => {
      const matchesClient =
        je.subLedgerId === partyId ||
        je.clientId === partyId ||
        (je.subLedgerName && partyAliasSet.has(String(je.subLedgerName).trim())) ||
        (je.clientName && partyAliasSet.has(String(je.clientName).trim())) ||
        (je.lines || []).some(
          (l) => l.subledgerId === partyId || (l.subledgerName && partyAliasSet.has(String(l.subledgerName).trim()))
        );
      if (!matchesClient) return;

      const isReclassJe =
        RECLASS_SOURCE_TYPES.has(String(je.sourceDocType || '')) ||
        (je.sourceDocType === 'reversal' &&
          (String(je.originalEntryId || '').startsWith('JE-STL-') ||
            String(je.originalEntryId || '').startsWith('JE-ADV-')));

      // Exclude internal AR <-> Advance / Deduction settlement reclassifications in Combined view
      // EXCEPT keep client_settlement ONLY if it booked a contract deduction (debit 3020108 > 0)!
      // Wait: if a client_settlement had BOTH advanceTotal (2020205) AND deductTotal (3020108),
      // only credit on 1020301 for deductTotal reduces combined client receivable, NOT 2020205 reclass!
      const isPureReclassInCombined =
        isReclassJe &&
        !(
          je.sourceDocType === 'client_settlement' &&
          (je.lines || []).some((l) => String(l.accountCode || '').trim() === '3020108')
        );
      if (accountScope === 'combined' && isPureReclassInCombined) {
        return;
      }

      let debit = 0;
      let credit = 0;
      let matchedAnyLine = false;
      const matchedGlCodes = new Set();

      (je.lines || []).forEach((l) => {
        const lineSubId = String(l.subledgerId || '').trim();
        const isPartnerLine =
          lineSubId === partyId ||
          (l.subledgerName && partyAliasSet.has(String(l.subledgerName).trim()));
        if (!isPartnerLine) return;
        const lCode = String(l.accountCode || '').trim();
        // Exclude 3020108 (contract rebate expense line tagged with clientId) from Client Statement lines
        if (lCode === '3020108') return;
        // In Combined view on mixed deduction+advance client_settlement, exclude 2020205 debit & cap 1020301 credit to deduction portion only
        if (!doesGlMatchScope(lCode)) return;
        matchedAnyLine = true;
        if (lCode) matchedGlCodes.add(lCode);
        debit += Number(l.debit) || 0;
        credit += Number(l.credit) || 0;
      });

      if (accountScope === 'combined' && je.sourceDocType === 'client_settlement') {
        // Only reflect the contract-deduction credit portion in Combined view (not the 2020205 advance part)
        const dedExpenseAmt = (je.lines || [])
          .filter((l) => String(l.accountCode || '').trim() === '3020108')
          .reduce((s, l) => s + (Number(l.debit) || 0), 0);
        const netCredit = round2(dedExpenseAmt);
        if (netCredit <= 0.01) return;
        debit = 0;
        credit = netCredit;
      }

      if (!matchedAnyLine) return;
      if (debit === 0 && credit === 0 && accountScope === 'combined') {
        debit = Number(je.totalDebit) || 0;
        credit = Number(je.totalCredit) || 0;
      }

      const isRev = je.status === 'reversed' || je.id?.startsWith('JE-REV-');
      const date = je.entryDate || extractDateStr(je.createdAt);
      const { taxDocType, taxDocNumber, taxDocDate } = resolveJeTaxMeta(je, 'client', formatClientSerial, date);

      let resolvedTypeLabel = isRev
        ? (isAr ? 'قيد عكسي' : 'Reversal Journal')
        : (isAr ? 'قيد يومية ومبيعات' : 'Sales Journal');
      if (!isRev) {
        if (je.originType === 'opening_balance' || String(je.id || '').startsWith('JE-OB-')) {
          resolvedTypeLabel = isAr ? 'رصيد افتتاحي' : 'Opening Balance';
        } else if (je.sourceDocType === 'sales_invoice') {
          resolvedTypeLabel =
            je.docType === 'DeliveryNote'
              ? (isAr ? 'إذن تسليم مبيعات' : 'Sales Delivery Note')
              : (isAr ? 'فاتورة مبيعات' : 'Sales Invoice');
        } else if (je.sourceDocType === 'bank_transaction') {
          resolvedTypeLabel = matchedGlCodes.has(cliAdvCode)
            ? (isAr ? `تحصيل بنكي مقدم (${cliAdvCode})` : `Bank Client Advance (${cliAdvCode})`)
            : (isAr ? 'تحصيل بنكي من العميل' : 'Bank Client Receipt');
        } else if (je.sourceDocType === 'client_settlement') {
          resolvedTypeLabel = isAr ? 'خصم عقود / تسوية عميل' : 'Contract Rebate / Settlement';
        } else if (je.sourceDocType === 'client_advance_settlement') {
          resolvedTypeLabel = isAr ? 'تسوية دفعة مقدمة' : 'Advance Settlement';
        } else if (je.sourceDocType === 'client_advance_reclass') {
          resolvedTypeLabel = isAr ? 'ترحيل فائض كدفعة مقدمة' : 'Overpayment -> Advance';
        }
      }

      const isClientBankJe = je.sourceDocType === 'bank_transaction';
      items.push({
        id: je.id,
        sourceDocType: 'journal',
        glCode: Array.from(matchedGlCodes)[0] || '',
        isAdvanceGl: matchedGlCodes.has(cliAdvCode),
        typeLabel: resolvedTypeLabel,
        docNo: je.entryNumber || je.id,
        reference:
          je.serialNo && formatClientSerial
            ? `#${formatClientSerial(je.serialNo, je.docType)}`
            : (je.sourceDocId || je.referenceNumber || je.id),
        date,
        createdAt: je.createdAt || date,
        description: (isAr ? je.descriptionAr : (je.descriptionEn || je.descriptionAr)) || je.description || `قيد عميل - ${partyName}`,
        taxDocType,
        taxDocNumber,
        taxDocDate,
        etaPortalRegistered: Boolean(je.etaPortalRegistered),
        taxInvoiceNo: taxDocNumber,
        isTaxOfficial: Boolean(je.isTaxOfficial || taxDocNumber),
        isPaymentDoc: isClientBankJe,
        paymentVoucherType: isClientBankJe
          ? formatPaymentVoucherLabel(je, resolvedTypeLabel)
          : '',
        paymentVoucherNo: isClientBankJe
          ? String(je.referenceNumber || je.chequeNumber || je.sourceDocId || je.entryNumber || je.id || '').trim()
          : '',
        debit,
        credit,
        status: isRev ? 'reversed' : je.status || 'posted',
        isReversed: isRev,
        reversalReason: je.reversalReason || '',
        raw: je,
      });
    });
  }

  items.sort((a, b) => {
    const dateA = a.date || a.createdAt || '';
    const dateB = b.date || b.createdAt || '';
    return String(dateA).localeCompare(String(dateB));
  });
  pendingItems.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

  return { transactions: items, pendingItems };
}

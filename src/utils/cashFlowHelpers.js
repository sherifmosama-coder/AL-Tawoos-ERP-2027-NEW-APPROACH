/**
 * Unified Cash Flow Statement computation helper.
 * Combines posted Cash Safe vouchers (`cash_transactions`) and posted Bank / Treasury
 * Journal Entries (`journal_entries`) while excluding internal zero-sum exchanges and
 * intra-cash transfers so Ending Cash reconciles cleanly with Cash & Banks GL balances.
 */

const DEFAULT_BANK_GL_CODES = ['1020103'];
const DEFAULT_INVESTMENT_GL_CODES = ['1020104'];
const DEFAULT_CASH_SAFE_GL_CODES = ['1020101'];

function resolveCounterCategory(counterCode, hierarchyMap, explicitFallback = 'operating', investmentCodes = null) {
  const code = String(counterCode || '').trim();
  const acc = code ? hierarchyMap.get(code) : null;
  if (acc?.cashFlowCategory) return acc.cashFlowCategory;
  if (code.startsWith('20204') || code.startsWith('2010') || code.startsWith('203')) return 'financing';
  if ((investmentCodes && investmentCodes.has(code)) || code.startsWith('101')) return 'investing';
  return explicitFallback || 'operating';
}

function isPureCashOrBankTransfer(lines, cashAndBankCodes) {
  if (!Array.isArray(lines) || lines.length === 0) return false;
  let hasActiveLine = false;
  for (const line of lines) {
    const debit = Number(line?.debit) || 0;
    const credit = Number(line?.credit) || 0;
    if (debit === 0 && credit === 0) continue;
    hasActiveLine = true;
    const code = String(line?.accountCode || '').trim();
    if (!code || !cashAndBankCodes.has(code)) {
      return false;
    }
  }
  return hasActiveLine;
}

export function computeUnifiedCashFlow({
  priorCashTxs = [],
  periodCashTxs = [],
  priorJournalEntries = [],
  periodJournalEntries = [],
  hierarchyMap = new Map(),
  bankGlCodes = DEFAULT_BANK_GL_CODES,
  cashSafeGlCodes = DEFAULT_CASH_SAFE_GL_CODES,
  investmentGlCodes = DEFAULT_INVESTMENT_GL_CODES,
  internalTransferGlCode = ''
} = {}) {
  const bankCodes = new Set(Array.from(bankGlCodes || DEFAULT_BANK_GL_CODES).map((c) => String(c).trim()).filter(Boolean));
  if (bankCodes.size === 0) bankCodes.add('1020103');

  const safeCodes = new Set(Array.from(cashSafeGlCodes || DEFAULT_CASH_SAFE_GL_CODES).map((c) => String(c).trim()).filter(Boolean));
  if (safeCodes.size === 0) safeCodes.add('1020101');

  const investCodes = new Set(Array.from(investmentGlCodes || DEFAULT_INVESTMENT_GL_CODES).map((c) => String(c).trim()).filter(Boolean));

  const cashAndBankCodes = new Set([...bankCodes, ...safeCodes]);
  if (internalTransferGlCode) {
    cashAndBankCodes.add(String(internalTransferGlCode).trim());
  }

  let operatingInflows = 0;
  let operatingOutflows = 0;
  const operatingItems = [];

  let investingInflows = 0;
  let investingOutflows = 0;
  const investingItems = [];

  let financingInflows = 0;
  let financingOutflows = 0;
  const financingItems = [];

  let beginningCash = 0;

  const isSkippedCashTx = (tx) => (
    Boolean(tx?.resolvedLegs?.isTransfer)
    || tx?.glHandledByBankTx === true
    || tx?.glHandledByCustodyJe === true
    || tx?.direction === 'zero_sum'
    || tx?.type === 'change_exchange'
  );

  // 1a. Beginning Cash from prior cash vouchers (< startDate)
  priorCashTxs.forEach((tx) => {
    if (isSkippedCashTx(tx)) return;
    if (tx.resolvedIsOut) beginningCash -= Number(tx.resolvedAmount) || 0;
    else beginningCash += Number(tx.resolvedAmount) || 0;
  });

  // 1b. Beginning Cash from prior posted Bank Journal Entries (< startDate)
  priorJournalEntries.forEach((je) => {
    if (!je || (je.status && je.status !== 'posted') || je.isReversed === true) return;
    if (je.sourceDocType === 'cash_voucher') return;
    const lines = Array.isArray(je.lines) ? je.lines : [];
    if (isPureCashOrBankTransfer(lines, cashAndBankCodes)) return;

    let bankDelta = 0;
    let touchesBank = false;
    lines.forEach((line) => {
      const code = String(line?.accountCode || '').trim();
      if (!bankCodes.has(code)) return;
      touchesBank = true;
      bankDelta += (Number(line?.debit) || 0) - (Number(line?.credit) || 0);
    });
    if (touchesBank) {
      beginningCash += bankDelta;
    }
  });

  const pushCashFlowItem = (cat, isCashIn, amount, drillTx) => {
    if (cat === 'investing') {
      if (isCashIn) investingInflows += amount;
      else investingOutflows += amount;
      investingItems.push(drillTx);
    } else if (cat === 'financing') {
      if (isCashIn) financingInflows += amount;
      else financingOutflows += amount;
      financingItems.push(drillTx);
    } else {
      if (isCashIn) operatingInflows += amount;
      else operatingOutflows += amount;
      operatingItems.push(drillTx);
    }
  };

  // 2a. Period Cash Vouchers (startDate <= date <= endDate)
  periodCashTxs.forEach((tx) => {
    if (isSkippedCashTx(tx)) return;
    const amount = Number(tx.resolvedAmount) || 0;
    if (amount <= 0) return;

    const isCashIn = !tx.resolvedIsOut;
    const matchedAcc = hierarchyMap.get(tx.resolvedLegs?.mainAccountCode);
    const cat = resolveCounterCategory(
      tx.resolvedLegs?.mainAccountCode,
      hierarchyMap,
      tx.cashFlowCategory || 'operating',
      investCodes
    );

    pushCashFlowItem(cat, isCashIn, amount, {
      id: tx.id,
      voucherNumber: tx.voucherNumber || tx.id,
      date: tx.resolvedDate,
      safeName: tx.safeName || tx.bankAccountNameAr || tx.safeId || '-',
      type: tx.typeAr || tx.type || (isCashIn ? 'collection' : 'disbursement'),
      direction: isCashIn ? 'in' : 'out',
      description: tx.description || matchedAcc?.nameAr || '-',
      amount,
      flowType: isCashIn ? 'inflow' : 'outflow'
    });
  });

  // 2b. Period Posted Bank Journal Entries (startDate <= date <= endDate)
  periodJournalEntries.forEach((je) => {
    if (!je || (je.status && je.status !== 'posted') || je.isReversed === true) return;
    if (je.sourceDocType === 'cash_voucher') return;

    const lines = Array.isArray(je.lines) ? je.lines : [];
    if (isPureCashOrBankTransfer(lines, cashAndBankCodes)) return;

    let bankDelta = 0;
    let firstBankLine = null;
    const counterLines = [];

    lines.forEach((line) => {
      const code = String(line?.accountCode || '').trim();
      const debit = Number(line?.debit) || 0;
      const credit = Number(line?.credit) || 0;
      if (!code || (debit === 0 && credit === 0)) return;
      if (bankCodes.has(code)) {
        if (!firstBankLine) firstBankLine = line;
        bankDelta += debit - credit;
      } else {
        counterLines.push(line);
      }
    });

    if (!firstBankLine || Math.abs(bankDelta) < 0.005) return;

    const isCashIn = bankDelta > 0;
    const amount = Math.abs(bankDelta);
    const dominantCounter = counterLines.reduce((best, cur) => {
      const curMag = Math.max(Number(cur?.debit) || 0, Number(cur?.credit) || 0);
      const bestMag = best ? Math.max(Number(best?.debit) || 0, Number(best?.credit) || 0) : -1;
      return curMag > bestMag ? cur : best;
    }, null);

    const counterCode = String(dominantCounter?.accountCode || '').trim();
    const matchedCounterAcc = hierarchyMap.get(counterCode);
    const cat = resolveCounterCategory(counterCode, hierarchyMap, 'operating', investCodes);

    const resolvedDate = typeof (je.physicalDate || je.entryDate || je.date || je.createdAt) === 'string'
      ? (je.physicalDate || je.entryDate || je.date || je.createdAt).slice(0, 10)
      : '';

    pushCashFlowItem(cat, isCashIn, amount, {
      id: je.id,
      voucherNumber: je.entryNumber || je.id,
      date: resolvedDate,
      safeName: firstBankLine.subledgerName || firstBankLine.accountNameAr || je.bankAccountNameAr || 'Bank',
      type: je.sourceModule === 'banks'
        ? (isCashIn ? 'Bank Inflow (GL)' : 'Bank Outflow (GL)')
        : (isCashIn ? 'Bank Journal Inflow' : 'Bank Journal Outflow'),
      direction: isCashIn ? 'in' : 'out',
      description: je.descriptionAr || je.description || matchedCounterAcc?.nameAr || dominantCounter?.notes || '-',
      amount,
      flowType: isCashIn ? 'inflow' : 'outflow',
      isJournalEntry: true
    });
  });

  const netOperatingCash = operatingInflows - operatingOutflows;
  const netInvestingCash = investingInflows - investingOutflows;
  const netFinancingCash = financingInflows - financingOutflows;
  const netChangeInCash = netOperatingCash + netInvestingCash + netFinancingCash;
  const endingCash = beginningCash + netChangeInCash;

  return {
    operatingInflows,
    operatingOutflows,
    netOperatingCash,
    operatingItems,
    investingInflows,
    investingOutflows,
    netInvestingCash,
    investingItems,
    financingInflows,
    financingOutflows,
    netFinancingCash,
    financingItems,
    netChangeInCash,
    beginningCash,
    endingCash,
    // Aliases for Print Slip compatibility
    operatingCashFlow: netOperatingCash,
    investingCashFlow: netInvestingCash,
    financingCashFlow: netFinancingCash,
    openingCashBalance: beginningCash,
    closingCashBalance: endingCash
  };
}

import {
  computeErpBalanceAsOfDate,
  getAccountBookBalance,
  getAccountFacilityMetrics,
  sortBankAccountsGlobal,
} from './bankEngine.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export function addDaysIso(dateStr, days = 0) {
  const clean = String(dateStr || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return '';
  const [y, m, d] = clean.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + Number(days || 0)));
  return dt.toISOString().slice(0, 10);
}

export function resolveAccountFloorLimit(account = {}) {
  if (account?.accountType === 'overdraft') {
    const limit = Math.max(0, Number(account.creditLimit) || 0);
    return limit > 0 ? -limit : 0;
  }
  return 0;
}

/**
 * Replicates the 3-mode waterfall review tabs (`DONE`, `UPCOMING`, `ALL`) from `🏦 BANKS 25-26`:
 * - DONE: Opening balance as of `fromDate - 1` + `done` rows with running Done balance.
 * - UPCOMING: Today's live cleared balance + pending (`not_yet` + `expected`) rows with 2 progressive tracks (`notYetBalance` and cumulative `expectedBalance`).
 * - ALL: Opening balance as of `fromDate - 1` + chronological rows across all 3 tracks (`doneBalance`, `notYetBalance`, `expectedBalance`).
 */
export function buildAccountWaterfall({
  account,
  transactions = [],
  viewType = 'DONE',
  fromDate = '',
  toDate = '',
  todayStr = new Date().toISOString().slice(0, 10),
} = {}) {
  if (!account || !account.id) {
    return {
      viewType,
      anchorBalance: 0,
      anchorDate: '',
      closingDoneBalance: 0,
      closingNotYetBalance: 0,
      closingExpectedBalance: 0,
      rows: [],
      shortfallCount: 0,
      firstShortfall: null,
    };
  }

  const mode = String(viewType || 'DONE').toUpperCase();
  const cleanFrom = String(fromDate || '').trim().slice(0, 10);
  const cleanTo = String(toDate || '').trim().slice(0, 10);
  const cleanToday = String(todayStr || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const floorLimit = resolveAccountFloorLimit(account);

  let anchorBalance = 0;
  let anchorDate = '';
  if (mode === 'UPCOMING') {
    anchorBalance = round2(getAccountBookBalance(account));
    anchorDate = cleanToday;
  } else if (cleanFrom && /^\d{4}-\d{2}-\d{2}$/.test(cleanFrom)) {
    const prevDay = addDaysIso(cleanFrom, -1);
    anchorBalance = round2(computeErpBalanceAsOfDate(account, transactions, prevDay).erpAsOfBalance);
    anchorDate = prevDay;
  } else {
    anchorBalance = round2(Number(account.openingBalance) || 0);
    anchorDate = String(account.openingBalanceDate || '').slice(0, 10);
  }

  const relevant = (transactions || [])
    .filter((tx) => {
      if (!tx || tx.isDeleted) return false;
      if ((tx.bankAccountId || tx.bankId) !== account.id) return false;
      const st = String(tx.status || '').toLowerCase();
      if (mode === 'DONE') {
        if (st !== 'done') return false;
        const d = String(tx.valueDate || tx.postingDate || tx.expectedValueDate || '').slice(0, 10);
        if (cleanFrom && d && d < cleanFrom) return false;
        if (cleanTo && d && d > cleanTo) return false;
        return true;
      }
      if (mode === 'UPCOMING') {
        if (st !== 'not_yet' && st !== 'expected') return false;
        const d = String(tx.expectedValueDate || tx.chequeDueDate || tx.postingDate || '').slice(0, 10);
        if (cleanTo && d && d > cleanTo) return false;
        return true;
      }
      // ALL mode
      if (st !== 'done' && st !== 'not_yet' && st !== 'expected') return false;
      const d =
        st === 'done'
          ? String(tx.valueDate || tx.postingDate || tx.expectedValueDate || '').slice(0, 10)
          : String(tx.expectedValueDate || tx.chequeDueDate || tx.postingDate || '').slice(0, 10);
      if (cleanFrom && d && d < cleanFrom) return false;
      if (cleanTo && d && d > cleanTo) return false;
      return true;
    })
    .map((tx) => {
      const st = String(tx.status || '').toLowerCase();
      const effDate =
        st === 'done'
          ? String(tx.valueDate || tx.postingDate || tx.expectedValueDate || '').slice(0, 10)
          : String(tx.expectedValueDate || tx.chequeDueDate || tx.postingDate || '').slice(0, 10);
      return { tx, st, effDate };
    })
    .sort((a, b) => {
      const cmp = (a.effDate || '9999-12-31').localeCompare(b.effDate || '9999-12-31');
      if (cmp !== 0) return cmp;
      return String(a.tx.id || '').localeCompare(String(b.tx.id || ''));
    });

  let runDone = anchorBalance;
  let runNotYet = anchorBalance;
  let runExpected = anchorBalance;
  let shortfallCount = 0;
  let firstShortfall = null;

  const rows = relevant.map(({ tx, st, effDate }) => {
    const debit = round2(Number(tx.debit) || 0);
    const credit = round2(Number(tx.credit) || 0);

    const doneDebit = st === 'done' ? debit : 0;
    const doneCredit = st === 'done' ? credit : 0;
    const notYetDebit = st === 'not_yet' ? debit : 0;
    const notYetCredit = st === 'not_yet' ? credit : 0;
    const expectedDebit = st === 'expected' ? debit : 0;
    const expectedCredit = st === 'expected' ? credit : 0;

    if (mode === 'DONE') {
      runDone = round2(runDone + doneDebit - doneCredit);
      runNotYet = runDone;
      runExpected = runDone;
    } else if (mode === 'UPCOMING') {
      runNotYet = round2(runNotYet + notYetDebit - notYetCredit);
      runExpected = round2(runExpected + notYetDebit - notYetCredit + expectedDebit - expectedCredit);
    } else {
      // ALL waterfall: Done updates all 3 cumulative baselines; Not Yet shifts NotYet & Expected; Expected shifts Expected
      runDone = round2(runDone + doneDebit - doneCredit);
      runNotYet = round2(runNotYet + doneDebit - doneCredit + notYetDebit - notYetCredit);
      runExpected = round2(
        runExpected + doneDebit - doneCredit + notYetDebit - notYetCredit + expectedDebit - expectedCredit
      );
    }

    const activeProjected = mode === 'DONE' ? runDone : Math.min(runNotYet, runExpected);
    const isShortfall =
      account.accountType !== 'loan' &&
      (st === 'not_yet' || st === 'expected') &&
      activeProjected < floorLimit - 0.005;

    if (isShortfall) {
      shortfallCount += 1;
      if (!firstShortfall) {
        firstShortfall = {
          txId: tx.id,
          date: effDate,
          projectedBalance: activeProjected,
          deficitAmount: round2(floorLimit - activeProjected),
          description: tx.description || '',
          status: st,
        };
      }
    }

    return {
      tx,
      status: st,
      effDate,
      debit,
      credit,
      doneDebit,
      doneCredit,
      doneBalance: runDone,
      notYetDebit,
      notYetCredit,
      notYetBalance: runNotYet,
      expectedDebit,
      expectedCredit,
      expectedBalance: runExpected,
      isShortfall,
      deficitAmount: isShortfall ? round2(floorLimit - activeProjected) : 0,
    };
  });

  return {
    viewType: mode,
    anchorBalance,
    anchorDate,
    closingDoneBalance: runDone,
    closingNotYetBalance: runNotYet,
    closingExpectedBalance: runExpected,
    rows,
    shortfallCount,
    firstShortfall,
  };
}

/**
 * Computes multi-account 30 / 60 / 90-day Liquidity & Cash-Flow Forecast,
 * #1 Main Account coverage, FX currency summary, and approaching shortfall alerts.
 */
export function computeTreasuryForecastAndAlerts({
  accounts = [],
  transactions = [],
  todayStr = new Date().toISOString().slice(0, 10),
} = {}) {
  const cleanToday = String(todayStr || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const d7 = addDaysIso(cleanToday, 7);
  const d30 = addDaysIso(cleanToday, 30);
  const d60 = addDaysIso(cleanToday, 60);
  const d90 = addDaysIso(cleanToday, 90);

  const sortedAccounts = sortBankAccountsGlobal((accounts || []).filter((a) => !a.isDeleted && a.isActive !== false));
  const mainAccount =
    sortedAccounts.find((a) => a.isMainAccount) ||
    sortedAccounts.find((a) => ['current', 'saving'].includes(a.accountType || 'current')) ||
    sortedAccounts[0] ||
    null;

  const alerts = [];
  const accountForecasts = [];
  const currencyMap = new Map();

  const ensureCurrencyBucket = (curr) => {
    const code = String(curr || 'EGP').toUpperCase();
    if (!currencyMap.has(code)) {
      currencyMap.set(code, {
        currency: code,
        accountCount: 0,
        clearedOperating: 0,
        overdraftHeadroom: 0,
        overdraftDrawn: 0,
        d30In: 0,
        d30Out: 0,
        d30Closing: 0,
        d60In: 0,
        d60Out: 0,
        d60Closing: 0,
        d90In: 0,
        d90Out: 0,
        d90Closing: 0,
      });
    }
    return currencyMap.get(code);
  };

  sortedAccounts.forEach((acc) => {
    const nature = acc.accountType || 'current';
    const curr = String(acc.currency || 'EGP').toUpperCase();
    const bucket = ensureCurrencyBucket(curr);
    bucket.accountCount += 1;

    const liveBal = round2(getAccountBookBalance(acc));
    if (nature === 'current' || nature === 'saving') {
      bucket.clearedOperating = round2(bucket.clearedOperating + liveBal);
    } else if (nature === 'overdraft') {
      const m = getAccountFacilityMetrics(acc);
      bucket.overdraftHeadroom = round2(bucket.overdraftHeadroom + (m.availableHeadroom || 0));
      bucket.overdraftDrawn = round2(bucket.overdraftDrawn + (m.drawnAmount || 0));
    }

    const wf90 = buildAccountWaterfall({
      account: acc,
      transactions,
      viewType: 'UPCOMING',
      toDate: d90,
      todayStr: cleanToday,
    });

    const horizonNet = (limitDate) => {
      let inflow = 0;
      let outflow = 0;
      let minBal = liveBal;
      wf90.rows.forEach((r) => {
        if (r.effDate && r.effDate > limitDate) return;
        inflow += r.debit;
        outflow += r.credit;
        minBal = Math.min(minBal, r.notYetBalance, r.expectedBalance);
      });
      return {
        inflow: round2(inflow),
        outflow: round2(outflow),
        closing: round2(liveBal + inflow - outflow),
        minBalance: round2(minBal),
      };
    };

    const h30 = horizonNet(d30);
    const h60 = horizonNet(d60);
    const h90 = horizonNet(d90);

    if (nature === 'current' || nature === 'saving' || nature === 'overdraft') {
      bucket.d30In = round2(bucket.d30In + h30.inflow);
      bucket.d30Out = round2(bucket.d30Out + h30.outflow);
      bucket.d30Closing = round2(bucket.d30Closing + h30.closing);
      bucket.d60In = round2(bucket.d60In + h60.inflow);
      bucket.d60Out = round2(bucket.d60Out + h60.outflow);
      bucket.d60Closing = round2(bucket.d60Closing + h60.closing);
      bucket.d90In = round2(bucket.d90In + h90.inflow);
      bucket.d90Out = round2(bucket.d90Out + h90.outflow);
      bucket.d90Closing = round2(bucket.d90Closing + h90.closing);
    }

    // Track pending outflows even for loans (maturing loan installments)
    const pendingRows = wf90.rows.length;
    if (wf90.firstShortfall) {
      const sfDate = wf90.firstShortfall.date || cleanToday;
      let severity = '90d';
      if (sfDate <= d7) severity = 'critical_7d';
      else if (sfDate <= d30) severity = 'warning_30d';
      else if (sfDate <= d60) severity = 'upcoming_60d';

      alerts.push({
        accountId: acc.id,
        accountNameAr: acc.bankNameAr || acc.accountLabel || acc.id,
        accountNameEn: acc.bankNameEn || acc.accountLabel || acc.id,
        bankGroup: acc.bankGroup || '',
        currency: curr,
        isMainAccount: Boolean(acc.isMainAccount),
        currentBalance: liveBal,
        firstShortfallDate: sfDate,
        projectedBalance: wf90.firstShortfall.projectedBalance,
        deficitAmount: wf90.firstShortfall.deficitAmount,
        triggeringTxId: wf90.firstShortfall.txId,
        triggeringDesc: wf90.firstShortfall.description,
        shortfallCount: wf90.shortfallCount,
        severity,
      });
    }

    // Also inspect monthlyPaymentDay approaching within 7 days for Loans & Overdrafts
    if ((nature === 'loan' || nature === 'overdraft') && Number(acc.monthlyPaymentDay) >= 1) {
      const payDay = Math.min(28, Math.max(1, Number(acc.monthlyPaymentDay)));
      const [yy, mm, dd] = cleanToday.split('-').map(Number);
      let nextPayDate = new Date(Date.UTC(yy, mm - 1, payDay));
      if (dd > payDay) {
        nextPayDate = new Date(Date.UTC(yy, mm, payDay));
      }
      const nextPayIso = nextPayDate.toISOString().slice(0, 10);
      if (nextPayIso <= d7) {
        const estAmt = Number(acc.installmentAmount) || Number(acc.monthlyEstimatedCharge) || 0;
        if (estAmt > 0 && nature === 'loan' && mainAccount && mainAccount.id !== acc.id) {
          const mainBal = round2(getAccountBookBalance(mainAccount));
          if (mainBal < estAmt) {
            alerts.push({
              accountId: mainAccount.id,
              accountNameAr: `${mainAccount.bankNameAr || mainAccount.id} (تغطية قسط ${acc.bankNameAr || acc.id})`,
              accountNameEn: `${mainAccount.bankNameEn || mainAccount.id} (Cover ${acc.bankNameEn || acc.id})`,
              bankGroup: mainAccount.bankGroup || '',
              currency: String(mainAccount.currency || 'EGP').toUpperCase(),
              isMainAccount: Boolean(mainAccount.isMainAccount),
              currentBalance: mainBal,
              firstShortfallDate: nextPayIso,
              projectedBalance: round2(mainBal - estAmt),
              deficitAmount: round2(estAmt - mainBal),
              triggeringTxId: '',
              triggeringDesc: `Payment day (${payDay}) approaching for ${acc.bankNameEn || acc.id}`,
              shortfallCount: 1,
              severity: 'critical_7d',
            });
          }
        }
      }
    }

    accountForecasts.push({
      account: acc,
      liveBalance: liveBal,
      pendingCount: pendingRows,
      h30,
      h60,
      h90,
      shortfallCount: wf90.shortfallCount,
      firstShortfall: wf90.firstShortfall,
    });
  });

  const severityRank = { critical_7d: 0, warning_30d: 1, upcoming_60d: 2, '90d': 3 };
  alerts.sort((a, b) => {
    const r = (severityRank[a.severity] ?? 9) - (severityRank[b.severity] ?? 9);
    if (r !== 0) return r;
    return String(a.firstShortfallDate || '').localeCompare(String(b.firstShortfallDate || ''));
  });

  const currencySummaries = Array.from(currencyMap.values());
  const egpSummary = currencySummaries.find((c) => c.currency === 'EGP') || {
    currency: 'EGP',
    accountCount: 0,
    clearedOperating: 0,
    overdraftHeadroom: 0,
    overdraftDrawn: 0,
    d30In: 0,
    d30Out: 0,
    d30Closing: 0,
    d60In: 0,
    d60Out: 0,
    d60Closing: 0,
    d90In: 0,
    d90Out: 0,
    d90Closing: 0,
  };
  const fxSummaries = currencySummaries.filter((c) => c.currency !== 'EGP');

  return {
    todayStr: cleanToday,
    horizons: { d7, d30, d60, d90 },
    mainAccount,
    egpSummary,
    fxSummaries,
    currencySummaries,
    accountForecasts,
    alerts,
  };
}

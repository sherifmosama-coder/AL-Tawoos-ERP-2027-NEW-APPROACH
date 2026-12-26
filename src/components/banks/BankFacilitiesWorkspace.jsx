import React, { useState, useEffect, useMemo, useRef } from 'react';
import PeacockLoader from '../PeacockLoader';
import HairlineEmptyState from '../HairlineEmptyState';
import {
  Landmark,
  Percent,
  TrendingUp,
  CreditCard,
  Sparkles,
  CheckCircle2,
  Clock,
  CalendarDays,
  RefreshCw,
  ExternalLink,
  Settings2,
  ArrowUpRight,
  ArrowDownLeft,
  AlertTriangle,
  Check,
  X,
  Plus,
  Bot,
  ShieldCheck,
} from 'lucide-react';
import { doc, setDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../../firebase';
import {
  sortBankAccountsGlobal,
  getAccountDisplayName,
  getAccountBookBalance,
  getAccountFacilityMetrics,
  inferBankGroup,
  resolveBankInstitutionLabel,
} from '../../utils/bankEngine';
import {
  mergeFacilityProgramCatalog,
  generateLoanAmortizationSchedule,
  estimateOverdraftPeriodCharges,
  getEffectiveAnnualRatePct,
  matchEgyptianFundProfile,
  addMonthsIsoDate,
  diffMonthsBetweenIsoDates,
} from '../../utils/facilityProgramsEngine';
import FacilityProgramModal from './FacilityProgramModal';
import AdaptiveSelect from './AdaptiveSelect';
import { canAccessAction } from '../../config/appArchitecture';

function useNativeDialogController(isOpen, onClose) {
  const ref = useRef(null);
  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return undefined;
    if (isOpen && !dlg.open) dlg.showModal();
    else if (!isOpen && dlg.open) dlg.close();
    return undefined;
  }, [isOpen]);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return undefined;
    const handleClose = () => {
      dlg.returnValue = '';
      if (isOpen) onClose();
    };
    dlg.addEventListener('close', handleClose);
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const outside = (e) => {
        const r = dlg.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      const onDown = (e) => { pressedOutside = outside(e); };
      const onUp = (e) => { if (pressedOutside && outside(e)) dlg.close(); };
      dlg.addEventListener('pointerdown', onDown);
      dlg.addEventListener('pointerup', onUp);
      return () => {
        dlg.removeEventListener('close', handleClose);
        dlg.removeEventListener('pointerdown', onDown);
        dlg.removeEventListener('pointerup', onUp);
      };
    }
    return () => dlg.removeEventListener('close', handleClose);
  }, [isOpen, onClose]);

  return ref;
}

function getCairoTodayIsoClient() {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export default function BankFacilitiesWorkspace({
  banksList = [],
  bankConfig = {},
  bankTransactions = [],
  currentUser = {},
  permissions = {},
  initialFocusAccountId = '',
  onClearInitialFocusAccount = () => {},
  onOpenJournalForAccount = () => {},
  onOpenTxInJournal = () => {},
  isAr = true,
}) {
  const isGeneralAdmin = Boolean(currentUser.isGeneralAdmin || currentUser.role === 'general_admin');
  const canConfigure =
    isGeneralAdmin ||
    canAccessAction(permissions, 'banks', 'canManageFacilityPrograms', currentUser) ||
    canAccessAction(permissions, 'banks', 'canConfigureBanks', currentUser);
  const canTransact =
    isGeneralAdmin ||
    canAccessAction(permissions, 'banks', 'canPostFacilityTransactions', currentUser);
  const canManageFundNav =
    isGeneralAdmin ||
    canAccessAction(permissions, 'banks', 'canManageFundNav', currentUser);

  const sortedAllBanks = useMemo(() => sortBankAccountsGlobal(banksList), [banksList]);
  const loanAccounts = useMemo(
    () => sortedAllBanks.filter((b) => b.accountType === 'loan' && b.isActive !== false),
    [sortedAllBanks]
  );
  const overdraftAccounts = useMemo(
    () => sortedAllBanks.filter((b) => b.accountType === 'overdraft' && b.isActive !== false),
    [sortedAllBanks]
  );
  const investmentAccounts = useMemo(
    () => sortedAllBanks.filter((b) => b.accountType === 'investment' && b.isActive !== false),
    [sortedAllBanks]
  );
  const fundingAccounts = useMemo(
    () =>
      sortedAllBanks.filter(
        (b) => ['current', 'saving'].includes(b.accountType || 'current') && b.isActive !== false
      ),
    [sortedAllBanks]
  );

  const allPrograms = useMemo(
    () => mergeFacilityProgramCatalog(bankConfig?.facilityPrograms || []),
    [bankConfig?.facilityPrograms]
  );

  const [section, setSection] = useState('loans'); // 'loans' | 'overdrafts' | 'investments'
  const [selectedLoanId, setSelectedLoanId] = useState('');
  const [selectedOdId, setSelectedOdId] = useState('');
  const [selectedFundId, setSelectedFundId] = useState('');

  // Focus navigation from Overview cards
  useEffect(() => {
    if (!initialFocusAccountId) return;
    const acc = sortedAllBanks.find((b) => b.id === initialFocusAccountId);
    if (acc) {
      if (acc.accountType === 'loan') {
        setSection('loans');
        setSelectedLoanId(acc.id);
      } else if (acc.accountType === 'overdraft') {
        setSection('overdrafts');
        setSelectedOdId(acc.id);
      } else if (acc.accountType === 'investment') {
        setSection('investments');
        setSelectedFundId(acc.id);
      }
    }
    onClearInitialFocusAccount();
  }, [initialFocusAccountId, sortedAllBanks, onClearInitialFocusAccount]);

  useEffect(() => {
    if (!selectedLoanId && loanAccounts[0]?.id) setSelectedLoanId(loanAccounts[0].id);
  }, [selectedLoanId, loanAccounts]);

  useEffect(() => {
    if (!selectedOdId && overdraftAccounts[0]?.id) setSelectedOdId(overdraftAccounts[0].id);
  }, [selectedOdId, overdraftAccounts]);

  useEffect(() => {
    if (!selectedFundId && investmentAccounts[0]?.id) setSelectedFundId(investmentAccounts[0].id);
  }, [selectedFundId, investmentAccounts]);

  const activeLoan = useMemo(
    () => loanAccounts.find((b) => b.id === selectedLoanId) || loanAccounts[0] || null,
    [loanAccounts, selectedLoanId]
  );
  const activeOd = useMemo(
    () => overdraftAccounts.find((b) => b.id === selectedOdId) || overdraftAccounts[0] || null,
    [overdraftAccounts, selectedOdId]
  );
  const activeFund = useMemo(
    () => investmentAccounts.find((b) => b.id === selectedFundId) || investmentAccounts[0] || null,
    [investmentAccounts, selectedFundId]
  );

  const [toast, setToast] = useState('');
  const [errToast, setErrToast] = useState('');
  const showToast = (msg) => {
    setToast(msg);
    setErrToast('');
    setTimeout(() => setToast(''), 4500);
  };
  const showErr = (msg) => {
    setErrToast(msg);
    setTimeout(() => setErrToast(''), 6000);
  };

  // Program Library Modal
  const [programModalState, setProgramModalState] = useState({
    isOpen: false,
    targetAccount: null,
  });

  const handleSaveProgramCatalog = async (nextCustomPrograms) => {
    await setDoc(
      doc(db, 'system_config', 'bank_configuration'),
      {
        facilityPrograms: nextCustomPrograms,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    showToast(isAr ? 'تم حفظ مكتبة برامج التمويل بنجاح' : 'Facility program library saved.');
  };

  const handleAssignProgramToAccount = async (accountId, prog) => {
    const patch = {
      programId: prog.id,
      programConfig: prog,
      interestRate: getEffectiveAnnualRatePct(prog),
      monthlyPaymentDay: Number(prog.monthlyPaymentDay || (prog.facilityType === 'overdraft' ? 28 : 1)),
      updatedAt: new Date().toISOString(),
    };
    if (prog.activationDate) patch.loanStartDate = prog.activationDate;
    if (prog.endDate) {
      patch.maturityDate = prog.endDate;
      patch.expiryDate = prog.endDate;
    }
    await setDoc(doc(db, 'corporate_banks', accountId), patch, { merge: true });
    showToast(isAr ? 'تم ربط برنامج التمويل بالحساب بنجاح' : 'Program assigned to account.');
  };

  // ─── Loans: Inline Term Override & Amortization ─────────────────────────────
  const [loanTermEdit, setLoanTermEdit] = useState({
    loanPrincipal: '',
    loanStartDate: '',
    maturityDate: '',
    tenorMonths: '',
    monthlyPaymentDay: '1',
  });
  useEffect(() => {
    if (!activeLoan) return;
    const metrics = getAccountFacilityMetrics(activeLoan);
    const actDate =
      activeLoan.loanStartDate ||
      activeLoan.programConfig?.activationDate ||
      activeLoan.openingBalanceDate ||
      getCairoTodayIsoClient();
    const tenorVal = String(
      activeLoan.programConfig?.defaultTenorMonths || activeLoan.totalInstallments || 36
    );
    const matDate =
      activeLoan.maturityDate ||
      activeLoan.programConfig?.endDate ||
      (actDate && Number(tenorVal) > 0 ? addMonthsIsoDate(actDate, Number(tenorVal)) : '');
    setLoanTermEdit({
      loanPrincipal: String(activeLoan.loanPrincipal || metrics.outstandingDebt || ''),
      loanStartDate: actDate,
      maturityDate: matDate,
      tenorMonths: tenorVal,
      monthlyPaymentDay: String(
        activeLoan.monthlyPaymentDay ?? activeLoan.programConfig?.monthlyPaymentDay ?? 1
      ),
    });
  }, [activeLoan]);

  const activeLoanProgram = useMemo(() => {
    if (!activeLoan) return allPrograms[0];
    if (activeLoan.programConfig?.id) return activeLoan.programConfig;
    if (activeLoan.programId) {
      return allPrograms.find((p) => p.id === activeLoan.programId) || allPrograms[0];
    }
    return {
      ...allPrograms[0],
      id: 'ACCOUNT_CUSTOM',
      nameAr: isAr ? 'شروط الحساب الحالية (لم يتم اختيار برنامج)' : 'Account Base Terms',
      nameEn: 'Account Base Terms',
      baseRate: Number(activeLoan.interestRate || 5),
      marginRate: 0,
      defaultTenorMonths: Number(activeLoan.totalInstallments || 36),
    };
  }, [activeLoan, allPrograms, isAr]);

  const loanSchedule = useMemo(() => {
    if (!activeLoan) return { rows: [], summary: {} };
    return generateLoanAmortizationSchedule({
      loanPrincipal: Number(loanTermEdit.loanPrincipal || activeLoan.loanPrincipal || 0),
      startDate: loanTermEdit.loanStartDate || activeLoan.loanStartDate || getCairoTodayIsoClient(),
      maturityDate: loanTermEdit.maturityDate || activeLoan.maturityDate || '',
      tenorMonths: Number(loanTermEdit.tenorMonths || 0),
      monthlyPaymentDay: Number(loanTermEdit.monthlyPaymentDay || 0) || null,
      program: activeLoanProgram,
      paidInstallmentNos: activeLoan.paidInstallmentNos || [],
    });
  }, [activeLoan, loanTermEdit, activeLoanProgram]);

  // Live SSOT Tracking from bank_transactions (scheduleKey & facilityAccountId)
  const facilityTxByScheduleKey = useMemo(() => {
    const map = new Map();
    (bankTransactions || []).forEach((tx) => {
      if (!tx || tx.isDeleted || !tx.scheduleKey) return;
      map.set(String(tx.scheduleKey), tx);
    });
    return map;
  }, [bankTransactions]);

  const [loanPushFundingId, setLoanPushFundingId] = useState('');
  const [isPushingLoanSchedule, setIsPushingLoanSchedule] = useState(false);

  const loanScheduleEntriesWithKeys = useMemo(() => {
    if (!activeLoan) return [];
    const loanLabel = getAccountDisplayName(activeLoan, isAr);
    return (loanSchedule.rows || []).map((row) => {
      const scheduleKey = `SCH-LOAN-${activeLoan.id}-${row.installmentNo}`;
      const linkedTx = facilityTxByScheduleKey.get(scheduleKey) || null;
      return {
        row,
        scheduleKey,
        linkedTx,
        payload: {
          scheduleKey,
          installmentNo: row.installmentNo,
          dueDate: row.dueDate,
          amount: row.totalPayment,
          principalAmount: row.principalAmount,
          interestAmount: row.interestAmount,
          feeAmount: row.adminFeeAmount || 0,
          fundingAccountId: loanPushFundingId || '',
          status: 'not_yet',
          description: isAr
            ? `قسط قرض #${row.installmentNo} — ${loanLabel}`
            : `Loan installment #${row.installmentNo} — ${loanLabel}`,
        },
      };
    });
  }, [activeLoan, loanSchedule.rows, facilityTxByScheduleKey, loanPushFundingId, isAr]);

  const unpushedLoanCount = useMemo(
    () =>
      loanScheduleEntriesWithKeys.filter(
        (item) => !item.linkedTx && item.row.status !== 'paid' && item.payload.amount > 0
      ).length,
    [loanScheduleEntriesWithKeys]
  );

  const handlePushLoanSchedule = async () => {
    if (!activeLoan || unpushedLoanCount === 0) return;
    setIsPushingLoanSchedule(true);
    try {
      const fn = httpsCallable(functions, 'financePushFacilityScheduleToLedger');
      const entries = loanScheduleEntriesWithKeys
        .filter((i) => !i.linkedTx && i.row.status !== 'paid' && i.payload.amount > 0)
        .map((i) => i.payload);
      const res = await fn({
        accountId: activeLoan.id,
        facilityType: 'loan',
        entries,
        currentUser,
      });
      const created = res?.data?.createdCount ?? 0;
      const skipped = res?.data?.skippedCount ?? 0;
      showToast(
        isAr
          ? `تم إدراج ${created} قسط بحالة "لم يتم التنفيذ (Not Yet)" في سجل الحركات${skipped ? ` (تم تخطي ${skipped})` : ''}. يتم التنفيذ الفعلي من السجل.`
          : `Pushed ${created} installments (Not Yet) to Journal${skipped ? ` (${skipped} skipped)` : ''}. Mark Done in Journal.`
      );
    } catch (err) {
      showErr(err?.message || 'Failed pushing loan schedule');
    } finally {
      setIsPushingLoanSchedule(false);
    }
  };

  const handleSaveLoanContractTerms = async () => {
    if (!activeLoan) return;
    try {
      await setDoc(
        doc(db, 'corporate_banks', activeLoan.id),
        {
          loanPrincipal: Number(loanTermEdit.loanPrincipal || 0),
          loanStartDate: loanTermEdit.loanStartDate || '',
          maturityDate: loanTermEdit.maturityDate || loanSchedule.summary?.maturityDate || '',
          monthlyPaymentDay: Math.max(1, Math.min(31, Number(loanTermEdit.monthlyPaymentDay || 1))),
          totalInstallments: loanSchedule.summary?.installmentCount || Number(loanTermEdit.tenorMonths || 0),
          installmentAmount: loanSchedule.summary?.periodicInstallmentEstimate || activeLoan.installmentAmount || 0,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      showToast(isAr ? 'تم حفظ شروط وتواريخ القرض' : 'Loan contract terms saved.');
    } catch (e) {
      showErr(e?.message || 'Error saving terms');
    }
  };

  // Loan Payment Modal
  const [loanPayModal, setLoanPayModal] = useState({
    isOpen: false,
    installmentNo: null,
    scheduleKey: '',
    fundingAccountId: '', // NEVER pre-select order #1
    status: 'not_yet', // 'not_yet' | 'expected' (actual Done happens in Journal)
    valueDate: getCairoTodayIsoClient(),
    principalAmount: '0',
    interestAmount: '0',
    feeAmount: '0',
    refNumber: '',
    description: '',
    isSubmitting: false,
  });
  const loanPayDialogRef = useNativeDialogController(loanPayModal.isOpen, () =>
    setLoanPayModal((p) => ({ ...p, isOpen: false }))
  );

  const openPayInstallmentDialog = (row = null) => {
    setLoanPayModal({
      isOpen: true,
      installmentNo: row ? row.installmentNo : null,
      scheduleKey: row && activeLoan ? `SCH-LOAN-${activeLoan.id}-${row.installmentNo}` : '',
      fundingAccountId: loanPushFundingId || '',
      status: 'not_yet',
      valueDate: row?.dueDate || getCairoTodayIsoClient(),
      principalAmount: row && Number(row.principalAmount) > 0 ? String(row.principalAmount) : '',
      interestAmount: row && Number(row.interestAmount) > 0 ? String(row.interestAmount) : '',
      feeAmount: row && Number(row.adminFeeAmount) > 0 ? String(row.adminFeeAmount) : '',
      refNumber: '',
      description: row
        ? isAr
          ? `قسط قرض #${row.installmentNo} — ${getAccountDisplayName(activeLoan, true)}`
          : `Loan Installment #${row.installmentNo} — ${getAccountDisplayName(activeLoan, false)}`
        : '',
      isSubmitting: false,
    });
  };

  const handleSubmitLoanPayment = async (e) => {
    e.preventDefault();
    if (!activeLoan) return;
    setLoanPayModal((p) => ({ ...p, isSubmitting: true }));
    try {
      const fn = httpsCallable(functions, 'financePostLoanInstallment');
      await fn({
        loanAccountId: activeLoan.id,
        fundingAccountId: loanPayModal.fundingAccountId || '',
        installmentNo: loanPayModal.installmentNo,
        scheduleKey: loanPayModal.scheduleKey || '',
        status: loanPayModal.status || 'not_yet',
        valueDate: loanPayModal.valueDate,
        principalAmount: Number(loanPayModal.principalAmount || 0),
        interestAmount: Number(loanPayModal.interestAmount || 0),
        feeAmount: Number(loanPayModal.feeAmount || 0),
        refNumber: loanPayModal.refNumber,
        description: loanPayModal.description,
        currentUser,
      });
      setLoanPayModal((p) => ({ ...p, isOpen: false, isSubmitting: false }));
      showToast(
        isAr
          ? 'تم إدراج القسط في سجل الحركات البنكية بنجاح. يمكنك تنفيذ السداد (Done) من السجل.'
          : 'Installment scheduled in Bank Journal. Execute clearing (Done) from Journal.'
      );
    } catch (err) {
      setLoanPayModal((p) => ({ ...p, isSubmitting: false }));
      showErr(err?.message || 'Failed to schedule installment');
    }
  };

  // ─── Overdraft Charges Calculator & Poster ──────────────────────────────────
  const activeOdProgram = useMemo(() => {
    if (!activeOd) return allPrograms.find((p) => p.facilityType === 'overdraft') || allPrograms[0];
    if (activeOd.programConfig?.id) return activeOd.programConfig;
    if (activeOd.programId) {
      return allPrograms.find((p) => p.id === activeOd.programId) || allPrograms[1];
    }
    return {
      ...(allPrograms.find((p) => p.facilityType === 'overdraft') || allPrograms[1]),
      id: 'OD_BASE',
      baseRate: Number(activeOd.interestRate || 5),
      marginRate: 0,
    };
  }, [activeOd, allPrograms]);

  const [odCalc, setOdCalc] = useState({
    drawnBalance: '',
    days: '30',
    valueDate: getCairoTodayIsoClient(),
    refNumber: '',
    description: '',
    isSubmitting: false,
  });

  useEffect(() => {
    if (!activeOd) return;
    const metrics = getAccountFacilityMetrics(activeOd);
    setOdCalc((p) => ({
      ...p,
      drawnBalance: String(metrics.drawnAmount || 0),
    }));
  }, [activeOd]);

  const odEstimate = useMemo(() => {
    if (!activeOd) return { interestAmount: 0, dailyInterestAmount: 0, totalFees: 0, totalCharges: 0 };
    return estimateOverdraftPeriodCharges(activeOdProgram, {
      drawnBalance: Number(odCalc.drawnBalance || 0),
      days: Number(odCalc.days || 30),
    });
  }, [activeOd, activeOdProgram, odCalc]);

  const [isPushingOdSchedule, setIsPushingOdSchedule] = useState(false);

  const odSchedulePreview = useMemo(() => {
    if (!activeOd || odEstimate.interestAmount <= 0) return [];
    const today = getCairoTodayIsoClient();
    const [startY, startM] = today.split('-').map(Number);
    const payDay = Math.max(
      1,
      Math.min(28, Number(activeOd.monthlyPaymentDay ?? activeOdProgram.monthlyPaymentDay ?? 28))
    );
    const endIso =
      String(activeOd.expiryDate || activeOd.maturityDate || activeOdProgram.endDate || '').slice(0, 10) ||
      addMonthsIsoDate(today, 12);
    const entries = [];
    const odLabel = getAccountDisplayName(activeOd, isAr);

    for (let i = 0; i < 12; i += 1) {
      const d = new Date(Date.UTC(startY, startM - 1 + i, payDay));
      const dueIso = d.toISOString().slice(0, 10);
      if (dueIso < today) continue;
      if (endIso && dueIso > endIso) break;
      const ym = dueIso.slice(0, 7);
      const scheduleKey = `SCH-OD-${activeOd.id}-${ym}`;
      const linkedTx = facilityTxByScheduleKey.get(scheduleKey) || null;
      entries.push({
        scheduleKey,
        dueDate: dueIso,
        amount: odEstimate.interestAmount,
        linkedTx,
        payload: {
          scheduleKey,
          dueDate: dueIso,
          amount: odEstimate.interestAmount,
          interestAmount: odEstimate.interestAmount,
          status: 'expected',
          description: isAr
            ? `فائدة جاري مدين متوقعة (${ym}) — ${odLabel}`
            : `Expected Overdraft Interest (${ym}) — ${odLabel}`,
        },
      });
    }
    return entries;
  }, [activeOd, activeOdProgram, odEstimate.interestAmount, facilityTxByScheduleKey, isAr]);

  const unpushedOdCount = useMemo(
    () => odSchedulePreview.filter((e) => !e.linkedTx).length,
    [odSchedulePreview]
  );

  const activeOdLedgerRows = useMemo(() => {
    if (!activeOd) return [];
    return (bankTransactions || [])
      .filter(
        (tx) =>
          tx &&
          !tx.isDeleted &&
          (tx.facilityAccountId === activeOd.id || tx.bankAccountId === activeOd.id) &&
          ['interest', 'fees'].includes(tx.tranxType)
      )
      .sort((a, b) =>
        String(b.expectedValueDate || b.postingDate || '').localeCompare(
          String(a.expectedValueDate || a.postingDate || '')
        )
      )
      .slice(0, 18);
  }, [activeOd, bankTransactions]);

  const handlePushOdSchedule = async () => {
    if (!activeOd || unpushedOdCount === 0) return;
    setIsPushingOdSchedule(true);
    try {
      const fn = httpsCallable(functions, 'financePushFacilityScheduleToLedger');
      const entries = odSchedulePreview.filter((e) => !e.linkedTx).map((e) => e.payload);
      const res = await fn({
        accountId: activeOd.id,
        facilityType: 'overdraft',
        entries,
        currentUser,
      });
      const created = res?.data?.createdCount ?? 0;
      const skipped = res?.data?.skippedCount ?? 0;
      showToast(
        isAr
          ? `تم إدراج ${created} دفعة فائدة متوقعة (Expected) في سجل الحركات${skipped ? ` (تم تخطي ${skipped})` : ''}. التنفيذ الفعلي يتم من السجل.`
          : `Pushed ${created} expected interest rows to Journal${skipped ? ` (${skipped} skipped)` : ''}. Execute Done from Journal.`
      );
    } catch (err) {
      showErr(err?.message || 'Failed pushing overdraft schedule');
    } finally {
      setIsPushingOdSchedule(false);
    }
  };

  const handlePostOverdraftCharges = async () => {
    if (!activeOd || odEstimate.interestAmount <= 0) return;
    setOdCalc((p) => ({ ...p, isSubmitting: true }));
    try {
      const fn = httpsCallable(functions, 'financePostOverdraftCharges');
      const ym = String(odCalc.valueDate || getCairoTodayIsoClient()).slice(0, 7);
      await fn({
        overdraftAccountId: activeOd.id,
        status: 'expected',
        scheduleKey: `SCH-OD-${activeOd.id}-${ym}`,
        valueDate: odCalc.valueDate,
        interestAmount: odEstimate.interestAmount,
        feeAmount: 0,
        refNumber: odCalc.refNumber,
        description: odCalc.description,
        currentUser,
      });
      setOdCalc((p) => ({ ...p, isSubmitting: false }));
      showToast(
        isAr
          ? 'تم إدراج الفائدة بحالة "متوقع (Expected)" في سجل الحركات. يتم التنفيذ الفعلي من السجل.'
          : 'Overdraft interest scheduled (Expected) in Journal.'
      );
    } catch (err) {
      setOdCalc((p) => ({ ...p, isSubmitting: false }));
      showErr(err?.message || 'Failed to schedule overdraft interest');
    }
  };

  // ─── Investment Funds: AI Fetch + Explicit Date Confirmation Modal ──────────
  const [isFetchingNav, setIsFetchingNav] = useState(false);
  const [navModal, setNavModal] = useState({
    isOpen: false,
    actionType: 'nav_revaluation', // 'nav_revaluation' | 'buy_units' | 'sell_units'
    asOfDate: getCairoTodayIsoClient(),
    unitPrice: '',
    heldUnitsOverride: '',
    unitDelta: '',
    fundingAccountId: '', // NEVER auto-preselect order #1
    sourceUrl: '',
    notes: '',
    confirmedExplicitDate: false,
    isSubmitting: false,
  });
  const navDialogRef = useNativeDialogController(navModal.isOpen, () =>
    setNavModal((p) => ({ ...p, isOpen: false }))
  );

  const openNavConfirmationModal = (fund, candidate = null, mode = 'nav_revaluation') => {
    const today = getCairoTodayIsoClient();
    const resolvedPrice =
      candidate?.price != null ? String(candidate.price) : String(fund?.currentUnitPrice || '');
    const resolvedDate = candidate?.asOfDate || today;
    setNavModal({
      isOpen: true,
      actionType: mode,
      asOfDate: resolvedDate,
      unitPrice: resolvedPrice,
      heldUnitsOverride: String(fund?.heldUnits || 0),
      unitDelta: '',
      fundingAccountId: '',
      sourceUrl: candidate?.sourceUrl || '',
      notes: candidate?.notes || '',
      confirmedExplicitDate: false,
      isSubmitting: false,
    });
  };

  const handleManualFetchNavOnline = async (fundId = null) => {
    setIsFetchingNav(true);
    try {
      const fn = httpsCallable(functions, 'financeFetchInvestmentFundNav');
      const res = await fn({ bankAccountId: fundId, currentUser });
      const first = res?.data?.results?.[0]?.candidate;
      if (first?.price) {
        showToast(
          isAr
            ? `تم جلب سعر مرشح: ${first.price} ج.م بتاريخ ${first.asOfDate || 'غير محدد'} — يرجى المراجعة والاعتماد`
            : `Fetched candidate: ${first.price} EGP as of ${first.asOfDate || 'unknown'} — please review & confirm.`
        );
      } else {
        showErr(
          first?.notes ||
            (isAr
              ? 'تعذر جلب السعر تلقائياً — يمكنك إدخاله يدوياً أو ضبط أي مفتاح ذكاء اصطناعي مجاني من الإعدادات.'
              : 'Could not auto-fetch NAV — enter price manually or configure any free AI key in Settings.')
        );
      }
    } catch (err) {
      showErr(err?.message || 'NAV fetch failed');
    } finally {
      setIsFetchingNav(false);
    }
  };

  const handleConfirmApplyNav = async (e) => {
    e.preventDefault();
    if (!activeFund) return;
    if (String(navModal.asOfDate || '').slice(0, 10) > cairoToday) {
      showErr(
        isAr
          ? 'لا يمكن تحديد تاريخ مستقبلي لحركة صندوق استثمار منفذة (Done).'
          : 'As-Of Date cannot be in the future for Done fund transactions.'
      );
      return;
    }
    if (!navModal.confirmedExplicitDate) {
      showErr(
        isAr
          ? 'يرجى تأكيد خانة الموافقة الصريحة على السعر وتاريخ التسعير أولاً.'
          : 'Please tick the explicit Price + As-Of Date confirmation box first.'
      );
      return;
    }
    setNavModal((p) => ({ ...p, isSubmitting: true }));
    try {
      const fn = httpsCallable(functions, 'financeApplyInvestmentNavUpdate');
      const res = await fn({
        bankAccountId: activeFund.id,
        asOfDate: navModal.asOfDate,
        unitPrice: Number(navModal.unitPrice || 0),
        heldUnitsOverride: Number(navModal.heldUnitsOverride || 0),
        actionType: navModal.actionType,
        unitDelta: Number(navModal.unitDelta || 0),
        fundingAccountId: navModal.fundingAccountId,
        sourceUrl: navModal.sourceUrl,
        notes: navModal.notes,
        currentUser,
      });
      setNavModal((p) => ({ ...p, isOpen: false, isSubmitting: false }));
      const updatedExisting = res?.data?.updatedSameDayRecord;
      showToast(
        updatedExisting
          ? isAr
            ? `تم تحديث سجل تقييم اليوم (${navModal.asOfDate}) بنجاح دون إنشاء أي سجل مكرر`
            : `Updated existing same-day record for ${navModal.asOfDate} (no duplicate created).`
          : isAr
            ? `تم تسجيل وتأكيد سعر الوثيقة بتاريخ ${navModal.asOfDate} بنجاح`
            : `Confirmed daily NAV for ${navModal.asOfDate} and updated ledger.`
      );
    } catch (err) {
      setNavModal((p) => ({ ...p, isSubmitting: false }));
      showErr(err?.message || 'Failed to confirm NAV update');
    }
  };

  const formatMoney = (n) =>
    Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const activeFundFeed = activeFund ? matchEgyptianFundProfile(activeFund) : null;
  const cairoToday = getCairoTodayIsoClient();

  return (
    <div className={`space-y-4 ${isAr ? 'text-right' : 'text-left'}`}>
      {toast && (
        <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          <span>{toast}</span>
        </div>
      )}
      {errToast && (
        <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 text-xs font-bold flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
          <span>{errToast}</span>
        </div>
      )}

      {/* Workspace Navigation Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-2xl p-3 shadow-2xs">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSection('loans')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
              section === 'loans'
                ? 'bg-rose-600 text-white border-rose-600 shadow-2xs'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <CreditCard className="h-3.5 w-3.5" />
            <span>{isAr ? 'القروض وجداول السداد' : 'Loans & Amortization'}</span>
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-black/10">
              {loanAccounts.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSection('overdrafts')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
              section === 'overdrafts'
                ? 'bg-amber-600 text-white border-amber-600 shadow-2xs'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <Landmark className="h-3.5 w-3.5" />
            <span>{isAr ? 'تسهيلات الجاري المدين' : 'Overdraft Facilities'}</span>
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-black/10">
              {overdraftAccounts.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSection('investments')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
              section === 'investments'
                ? 'bg-violet-600 text-white border-violet-600 shadow-2xs'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <TrendingUp className="h-3.5 w-3.5" />
            <span>{isAr ? 'صناديق الاستثمار (أصول / ثمار)' : 'Investment Funds & Daily NAV'}</span>
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-black/10">
              {investmentAccounts.length}
            </span>
          </button>
        </div>
      </div>

      {/* SECTION 1: LOANS & AMORTIZATION */}
      {section === 'loans' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Loan Selector List */}
          <div className="lg:col-span-4 space-y-2">
            {loanAccounts.length === 0 ? (
              <HairlineEmptyState
                compact
                isAr={isAr}
                title={isAr ? 'لا توجد حسابات قروض مسجلة بعد.' : 'No loan accounts configured yet.'}
              />
            ) : (
              loanAccounts.map((loan) => {
                const active = loan.id === activeLoan?.id;
                const debt = getAccountFacilityMetrics(loan).outstandingDebt || 0;
                const prog =
                  loan.programConfig || allPrograms.find((p) => p.id === loan.programId);
                return (
                  <div
                    key={loan.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedLoanId(loan.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedLoanId(loan.id);
                      }
                    }}
                    className={`w-full text-start p-3.5 rounded-2xl border transition cursor-pointer ${
                      active
                        ? 'bg-rose-50 border-rose-400 ring-1 ring-rose-400'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-black px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                        {resolveBankInstitutionLabel(inferBankGroup(loan), bankConfig, isAr)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-black text-rose-700">
                          {formatMoney(debt)} {loan.currency || 'EGP'}
                        </span>
                        {canConfigure && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setProgramModalState({ isOpen: true, targetAccount: loan });
                            }}
                            title={isAr ? 'تخصيص / تعديل برنامج القرض' : 'Change / Tune Program'}
                            aria-label={isAr ? 'تخصيص / تعديل برنامج القرض' : 'Change / Tune Program'}
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-rose-100 text-slate-600 hover:text-rose-800 transition cursor-pointer"
                          >
                            <Settings2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="font-extrabold text-sm text-slate-900 mt-1.5">
                      {getAccountDisplayName(loan, isAr)}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
                      <span>{prog ? (isAr ? prog.nameAr : prog.nameEn) : (isAr ? 'بدون برنامج محدد' : 'No program bound')}</span>
                      {prog && (
                        <span className="font-mono font-bold text-slate-700">
                          {getEffectiveAnnualRatePct(prog)}%
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Active Loan Amortization Workspace */}
          {activeLoan && (
            <div className="lg:col-span-8 space-y-4">
              <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-black text-slate-900">
                      {getAccountDisplayName(activeLoan, isAr)}
                    </h2>
                    <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-slate-600">
                      <span className="font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
                        {isAr ? activeLoanProgram.nameAr : activeLoanProgram.nameEn}
                      </span>
                      <span className="font-mono font-black text-slate-800">
                        {getEffectiveAnnualRatePct(activeLoanProgram)}%
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {canTransact && (
                      <>
                        <div className="min-w-[175px]">
                          <AdaptiveSelect
                            options={[
                              { value: '', label: isAr ? '— حساب السداد (اختياري) —' : '— Funding Acc (Optional) —' },
                              ...fundingAccounts.map((acc) => ({
                                value: acc.id,
                                label: getAccountDisplayName(acc, isAr),
                              })),
                            ]}
                            value={loanPushFundingId}
                            onChange={(val) => setLoanPushFundingId(val || '')}
                            isAr={isAr}
                          />
                        </div>
                        <button
                          type="button"
                          disabled={isPushingLoanSchedule || unpushedLoanCount === 0}
                          onClick={handlePushLoanSchedule}
                          className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-black cursor-pointer transition ${
                            unpushedLoanCount === 0
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-default'
                              : 'bg-slate-900 hover:bg-slate-800 text-white'
                          }`}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>
                            {unpushedLoanCount === 0
                              ? isAr
                                ? 'الجدول مُدرج بالكامل ✓'
                                : 'Full Schedule Pushed ✓'
                              : isAr
                                ? `إدراج الجدول بالسجل (${unpushedLoanCount} Not Yet)`
                                : `Push Schedule (${unpushedLoanCount} Not Yet)`}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openPayInstallmentDialog(null)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>{isAr ? 'جدولة قسط مفرد' : 'Schedule Installment'}</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Inline Contract Inputs */}
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 bg-slate-50 p-3 rounded-2xl border border-slate-200/70">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">
                      {isAr ? 'أصل القرض (EGP)' : 'Loan Principal'}
                    </label>
                    <input
                      type="number"
                      placeholder="0"
                      step="0.01"
                      value={loanTermEdit.loanPrincipal}
                      onChange={(e) =>
                        setLoanTermEdit((p) => ({ ...p, loanPrincipal: e.target.value }))
                      }
                      className="w-full px-2.5 py-1.5 border border-slate-200 bg-white rounded-xl text-xs font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">
                      {isAr ? 'تاريخ التفعيل' : 'Activation Date'}
                    </label>
                    <input
                      type="date"
                      value={loanTermEdit.loanStartDate}
                      onChange={(e) => {
                        const nextAct = e.target.value;
                        const t = Math.max(1, Number(loanTermEdit.tenorMonths || 36));
                        setLoanTermEdit((p) => ({
                          ...p,
                          loanStartDate: nextAct,
                          maturityDate: nextAct ? addMonthsIsoDate(nextAct, t) : p.maturityDate,
                        }));
                      }}
                      className="w-full px-2.5 py-1.5 border border-slate-200 bg-white rounded-xl text-xs font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">
                      {isAr ? 'المدة (شهور)' : 'Tenor (Months)'}
                    </label>
                    <input
                      type="number"
                      placeholder="0"
                      min="1"
                      value={loanTermEdit.tenorMonths}
                      onChange={(e) => {
                        const nextTenor = Math.max(1, Number(e.target.value || 1));
                        setLoanTermEdit((p) => ({
                          ...p,
                          tenorMonths: e.target.value,
                          maturityDate: p.loanStartDate
                            ? addMonthsIsoDate(p.loanStartDate, nextTenor)
                            : p.maturityDate,
                        }));
                      }}
                      className="w-full px-2.5 py-1.5 border border-slate-200 bg-white rounded-xl text-xs font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">
                      {isAr ? 'تاريخ الانتهاء' : 'Ending Date'}
                    </label>
                    <input
                      type="date"
                      value={loanTermEdit.maturityDate}
                      onChange={(e) => {
                        const nextEnd = e.target.value;
                        const synced =
                          loanTermEdit.loanStartDate && nextEnd
                            ? Math.max(1, diffMonthsBetweenIsoDates(loanTermEdit.loanStartDate, nextEnd))
                            : loanTermEdit.tenorMonths;
                        setLoanTermEdit((p) => ({
                          ...p,
                          maturityDate: nextEnd,
                          tenorMonths: String(synced),
                        }));
                      }}
                      className="w-full px-2.5 py-1.5 border border-slate-200 bg-white rounded-xl text-xs font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">
                      {isAr ? 'يوم القسط الشهري (1-31)' : 'Payment Day (1-31)'}
                    </label>
                    <input
                      type="number"
                      placeholder="0"
                      min="1"
                      max="31"
                      value={loanTermEdit.monthlyPaymentDay}
                      onChange={(e) =>
                        setLoanTermEdit((p) => ({ ...p, monthlyPaymentDay: e.target.value }))
                      }
                      className="w-full px-2.5 py-1.5 border border-slate-200 bg-white rounded-xl text-xs font-mono font-bold"
                    />
                  </div>
                  <div className="flex items-end">
                    {canConfigure && (
                      <button
                        type="button"
                        onClick={handleSaveLoanContractTerms}
                        className="w-full px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer min-h-[32px]"
                      >
                        {isAr ? 'حفظ الشروط' : 'Save Terms'}
                      </button>
                    )}
                  </div>
                </div>

                {/* Summary KPIs */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                    <span className="text-[10px] font-bold text-slate-500 block">
                      {isAr ? 'المتبقي الفعلي دفترياً' : 'Current Liability'}
                    </span>
                    <span className="font-mono font-black text-rose-700 text-sm">
                      {formatMoney(Math.abs(getAccountBookBalance(activeLoan)))}
                    </span>
                  </div>
                  <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                    <span className="text-[10px] font-bold text-slate-500 block">
                      {isAr ? 'إجمالي فوائد الجدول' : 'Projected Total Interest'}
                    </span>
                    <span className="font-mono font-black text-slate-900 text-sm">
                      {formatMoney(loanSchedule.summary?.totalInterest || 0)}
                    </span>
                  </div>
                  <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                    <span className="text-[10px] font-bold text-slate-500 block">
                      {isAr ? 'إجمالي المستحق (أصل + فائدة)' : 'Total Payable (P + I)'}
                    </span>
                    <span className="font-mono font-black text-amber-700 text-sm">
                      {formatMoney(loanSchedule.summary?.totalPayable || 0)}
                    </span>
                  </div>
                  <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                    <span className="text-[10px] font-bold text-slate-500 block">
                      {isAr ? 'تاريخ الانتهاء المجدول' : 'Ending Date'}
                    </span>
                    <span className="font-mono font-black text-slate-900 text-sm">
                      {loanSchedule.summary?.maturityDate || '—'}
                    </span>
                  </div>
                </div>

                {/* Responsive Amortization Table */}
                <div
                  tabIndex={0}
                  role="region"
                  aria-label={isAr ? 'جدول استهلاك القرض' : 'Loan Amortization Schedule'}
                  className="overflow-auto max-h-[420px] border border-slate-200 rounded-2xl"
                >
                  <table className="w-full text-xs border-collapse">
                    <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700">
                      <tr>
                        <th className="p-2.5 text-start font-black whitespace-nowrap">#</th>
                        <th className="p-2.5 text-start font-black whitespace-nowrap">
                          {isAr ? 'تاريخ القسط' : 'Due Date'}
                        </th>
                        <th className="p-2.5 text-end font-black whitespace-nowrap">
                          {isAr ? 'أصل القسط (20204)' : 'Principal'}
                        </th>
                        <th className="p-2.5 text-end font-black whitespace-nowrap">
                          {isAr ? 'الفائدة (3020302)' : 'Interest'}
                        </th>
                        <th className="p-2.5 text-end font-black whitespace-nowrap">
                          {isAr ? 'إجمالي القسط' : 'Total Payment'}
                        </th>
                        <th className="p-2.5 text-end font-black whitespace-nowrap">
                          {isAr ? 'الرصيد المتبقي' : 'Closing Bal'}
                        </th>
                        <th className="p-2.5 text-center font-black whitespace-nowrap">
                          {isAr ? 'إجراء' : 'Action'}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {loanSchedule.rows.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="p-6 text-center text-slate-400 font-bold">
                            {isAr
                              ? 'أدخل أصل القرض واضغط "حفظ الشروط" لعرض جدول الأقساط.'
                              : 'Enter Loan Principal above to generate amortization schedule.'}
                          </td>
                        </tr>
                      ) : (
                        loanScheduleEntriesWithKeys.map(({ row, linkedTx }) => {
                          const txSt = linkedTx?.status;
                          const isPaid = row.status === 'paid' || txSt === 'done';
                          return (
                            <tr
                              key={row.installmentNo}
                              className={isPaid ? 'bg-emerald-50/50' : linkedTx ? 'bg-amber-50/30 hover:bg-amber-50/50' : 'hover:bg-slate-50'}
                            >
                              <td className="p-2.5 font-mono font-bold whitespace-nowrap">
                                {row.installmentNo}
                              </td>
                              <td className="p-2.5 font-mono whitespace-nowrap">{row.dueDate}</td>
                              <td className="p-2.5 text-end font-mono font-bold whitespace-nowrap">
                                {formatMoney(row.principalAmount)}
                              </td>
                              <td className="p-2.5 text-end font-mono text-amber-800 whitespace-nowrap">
                                {formatMoney(row.interestAmount)}
                              </td>
                              <td className="p-2.5 text-end font-mono font-black text-slate-900 whitespace-nowrap">
                                {formatMoney(row.totalPayment)}
                              </td>
                              <td className="p-2.5 text-end font-mono text-slate-600 whitespace-nowrap">
                                {formatMoney(row.closingPrincipal)}
                              </td>
                              <td className="p-2.5 text-center whitespace-nowrap">
                                {isPaid ? (
                                  <div className="inline-flex items-center gap-1.5">
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black">
                                      <Check className="h-3 w-3" />
                                      <span>Done ✓</span>
                                    </span>
                                    {linkedTx && (
                                      <button
                                        type="button"
                                        onClick={() => onOpenTxInJournal(linkedTx.id)}
                                        className="text-[10px] font-bold text-indigo-700 hover:underline cursor-pointer"
                                      >
                                        <ExternalLink className="h-3 w-3 inline" />
                                      </button>
                                    )}
                                  </div>
                                ) : linkedTx ? (
                                  <div className="inline-flex items-center gap-1.5">
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                                        txSt === 'expected'
                                          ? 'bg-sky-100 text-sky-800'
                                          : 'bg-amber-100 text-amber-800'
                                      }`}
                                    >
                                      {txSt === 'expected' ? 'Expected' : 'Not Yet'}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => onOpenTxInJournal(linkedTx.id)}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-bold cursor-pointer"
                                      title={isAr ? 'فتح في سجل الحركات للتنفيذ (Done)' : 'Open in Journal to execute'}
                                    >
                                      <ExternalLink className="h-2.5 w-2.5" />
                                      <span>{isAr ? 'السجل' : 'Journal'}</span>
                                    </button>
                                  </div>
                                ) : (
                                  canTransact && (
                                    <button
                                      type="button"
                                      onClick={() => openPayInstallmentDialog(row)}
                                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-[10px] font-bold cursor-pointer"
                                    >
                                      {isAr ? 'إدراج (Not Yet)' : 'Schedule'}
                                    </button>
                                  )
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SECTION 2: OVERDRAFT FACILITIES */}
      {section === 'overdrafts' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-4 space-y-2">
            {overdraftAccounts.map((od) => {
              const active = od.id === activeOd?.id;
              const m = getAccountFacilityMetrics(od);
              return (
                <div
                  key={od.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedOdId(od.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedOdId(od.id);
                    }
                  }}
                  className={`w-full text-start p-3.5 rounded-2xl border transition cursor-pointer ${
                    active
                      ? 'bg-amber-50 border-amber-400 ring-1 ring-amber-400'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-black px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                      {resolveBankInstitutionLabel(inferBankGroup(od), bankConfig, isAr)}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-xs font-black text-amber-800">
                        {formatMoney(m.drawnAmount)} / {formatMoney(m.creditLimit)}
                      </span>
                      {canConfigure && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setProgramModalState({ isOpen: true, targetAccount: od });
                          }}
                          title={isAr ? 'ضبط برنامج التسهيل' : 'Configure OD Program'}
                          aria-label={isAr ? 'ضبط برنامج التسهيل' : 'Configure OD Program'}
                          className="p-1.5 rounded-lg bg-slate-100 hover:bg-amber-100 text-slate-600 hover:text-amber-800 transition cursor-pointer"
                        >
                          <Settings2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="font-extrabold text-sm text-slate-900 mt-1.5">
                    {getAccountDisplayName(od, isAr)}
                  </div>
                </div>
              );
            })}
          </div>

          {activeOd && (
            <div className="lg:col-span-8 bg-white border border-slate-200 rounded-3xl p-5 shadow-2xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-black text-slate-900">
                    {getAccountDisplayName(activeOd, isAr)}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {isAr ? activeOdProgram.nameAr : activeOdProgram.nameEn} •{' '}
                    <span className="font-mono font-bold text-slate-800">
                      {getEffectiveAnnualRatePct(activeOdProgram)}%
                    </span>
                  </p>
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-amber-50/50 border border-amber-200/70 text-xs flex flex-wrap items-center justify-between gap-2 text-amber-950">
                <span>
                  {isAr
                    ? 'تسهيل بدون أقساط: تُحسب الفائدة يومياً على الرصيد المسحوب الفعلي وتُخصم شهرياً.'
                    : 'No fixed installments: interest accrues daily on drawn balance and debits monthly.'}
                </span>
                <div className="flex flex-wrap items-center gap-3 font-mono font-bold text-[11px]">
                  {(activeOd.loanStartDate || activeOdProgram.activationDate) && (
                    <span>
                      {isAr ? 'التفعيل:' : 'Active:'}{' '}
                      {activeOd.loanStartDate || activeOdProgram.activationDate}
                    </span>
                  )}
                  {(activeOd.expiryDate || activeOd.maturityDate || activeOdProgram.endDate) && (
                    <span>
                      {isAr ? 'الانتهاء:' : 'Ends:'}{' '}
                      {activeOd.expiryDate || activeOd.maturityDate || activeOdProgram.endDate}
                    </span>
                  )}
                  <span>
                    {isAr ? 'يوم خصم الفائدة:' : 'Monthly Interest Day:'}{' '}
                    {activeOd.monthlyPaymentDay ?? activeOdProgram.monthlyPaymentDay ?? 28}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-amber-50/60 border border-amber-200 rounded-2xl p-3.5">
                <div>
                  <label className="block text-[10px] font-bold text-amber-950 mb-1">
                    {isAr ? 'متوسط الرصيد المسحوب (EGP)' : 'Avg Drawn Balance (EGP)'}
                  </label>
                  <input
                    type="number"
                    placeholder="0"
                    value={odCalc.drawnBalance}
                    onChange={(e) => setOdCalc((p) => ({ ...p, drawnBalance: e.target.value }))}
                    className="w-full px-2.5 py-1.5 bg-white border border-amber-200 rounded-xl text-xs font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-amber-950 mb-1">
                    {isAr ? 'عدد الأيام المحتسبة' : 'Accrual Days'}
                  </label>
                  <input
                    type="number"
                    placeholder="0"
                    min="1"
                    value={odCalc.days}
                    onChange={(e) => setOdCalc((p) => ({ ...p, days: e.target.value }))}
                    className="w-full px-2.5 py-1.5 bg-white border border-amber-200 rounded-xl text-xs font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-amber-950 mb-1">
                    {isAr ? 'تاريخ الخصم' : 'Interest Value Date'}
                  </label>
                  <input
                    type="date"
                    value={odCalc.valueDate}
                    onChange={(e) => setOdCalc((p) => ({ ...p, valueDate: e.target.value }))}
                    className="w-full px-2.5 py-1.5 bg-white border border-amber-200 rounded-xl text-xs font-mono font-bold"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-4 text-xs font-mono">
                  <span className="text-slate-600">
                    {isAr ? 'الفائدة اليومية التقديرية:' : 'Est. Daily Interest:'}{' '}
                    <strong className="text-slate-900">{formatMoney(odEstimate.dailyInterestAmount)}</strong>
                  </span>
                  <span>
                    {isAr ? 'فائدة الفترة (3020302):' : 'Period Interest (3020302):'}{' '}
                    <strong className="text-amber-800 text-sm">{formatMoney(odEstimate.interestAmount)} EGP</strong>
                  </span>
                </div>

                {canTransact && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isPushingOdSchedule || unpushedOdCount === 0}
                      onClick={handlePushOdSchedule}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-black cursor-pointer ${
                        unpushedOdCount === 0
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-default'
                          : 'bg-slate-900 hover:bg-slate-800 text-white'
                      }`}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      <span>
                        {unpushedOdCount === 0
                          ? isAr
                            ? 'جدول الفوائد مُدرج ✓'
                            : 'Schedule Pushed ✓'
                          : isAr
                            ? `إدراج جدول الفوائد (${unpushedOdCount} Expected)`
                            : `Push Interest Schedule (${unpushedOdCount} Expected)`}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={odCalc.isSubmitting || odEstimate.interestAmount <= 0}
                      onClick={handlePostOverdraftCharges}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black cursor-pointer disabled:opacity-50"
                    >
                      <Percent className="h-4 w-4" />
                      <span>
                        {isAr
                          ? `إدراج فائدة متوقعة (${formatMoney(odEstimate.interestAmount)} ج.م)`
                          : `Schedule Expected Interest (${formatMoney(odEstimate.interestAmount)} EGP)`}
                      </span>
                    </button>
                  </div>
                )}
              </div>

              {/* Live Overdraft Ledger Tracking Table */}
              {activeOdLedgerRows.length > 0 && (
                <div className="border-t border-slate-100 pt-3 space-y-2">
                  <div className="text-[11px] font-black text-slate-700">
                    {isAr ? 'متابعة فوائد التسهيل في سجل الحركات (SSOT):' : 'Tracked Overdraft Interest Ledger (SSOT):'}
                  </div>
                  <div className="overflow-x-auto max-h-56 overflow-y-auto border border-slate-100 rounded-xl">
                    <table className="w-full text-[11px]">
                      <thead className="bg-slate-50 text-slate-500">
                        <tr>
                          <th className="p-2 text-start">{isAr ? 'التاريخ' : 'Date'}</th>
                          <th className="p-2 text-start">{isAr ? 'البيان' : 'Description'}</th>
                          <th className="p-2 text-end">{isAr ? 'المبلغ' : 'Amount'}</th>
                          <th className="p-2 text-center">{isAr ? 'الحالة' : 'Status'}</th>
                          <th className="p-2 text-center">{isAr ? 'السجل' : 'Journal'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {activeOdLedgerRows.map((rowTx) => (
                          <tr key={rowTx.id} className="hover:bg-slate-50">
                            <td className="p-2 font-mono whitespace-nowrap">
                              {rowTx.valueDate || rowTx.expectedValueDate || rowTx.postingDate}
                            </td>
                            <td className="p-2 font-bold text-slate-700 truncate max-w-[220px]">
                              {rowTx.description}
                            </td>
                            <td className="p-2 text-end font-mono font-black text-slate-900">
                              {formatMoney(rowTx.credit || rowTx.debit)}
                            </td>
                            <td className="p-2 text-center">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                                  rowTx.status === 'done'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : rowTx.status === 'not_yet'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-sky-100 text-sky-800'
                                }`}
                              >
                                {rowTx.status}
                              </span>
                            </td>
                            <td className="p-2 text-center">
                              <button
                                type="button"
                                onClick={() => onOpenTxInJournal(rowTx.id)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[10px] font-bold cursor-pointer"
                              >
                                <ExternalLink className="h-2.5 w-2.5" />
                                <span>{isAr ? 'فتح' : 'Open'}</span>
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: INVESTMENT FUNDS & DAILY NAV */}
      {section === 'investments' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-4 space-y-2">
            {investmentAccounts.map((fund) => {
              const active = fund.id === activeFund?.id;
              const bal = getAccountBookBalance(fund);
              const pending = fund.pendingNavCandidate;
              return (
                <button
                  key={fund.id}
                  type="button"
                  onClick={() => setSelectedFundId(fund.id)}
                  className={`w-full text-start p-3.5 rounded-2xl border transition cursor-pointer ${
                    active
                      ? 'bg-violet-50 border-violet-500 ring-1 ring-violet-500'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-black px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                      {resolveBankInstitutionLabel(inferBankGroup(fund), bankConfig, isAr)}
                    </span>
                    <span className="font-mono text-xs font-black text-violet-700">
                      {formatMoney(bal)} {fund.currency || 'EGP'}
                    </span>
                  </div>
                  <div className="font-extrabold text-sm text-slate-900 mt-1.5">
                    {getAccountDisplayName(fund, isAr)}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
                    <span>
                      {Number(fund.heldUnits || 0).toLocaleString()} {isAr ? 'وثيقة' : 'units'} ×{' '}
                      {Number(fund.currentUnitPrice || 0)}
                    </span>
                    {pending?.status === 'pending_confirm' && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-black">
                        {isAr ? 'سعر بانتظار التأكيد' : 'Pending Confirm'}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {activeFund && (
            <div className="lg:col-span-8 space-y-4">
              <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-black text-slate-900">
                      {getAccountDisplayName(activeFund, isAr)}
                    </h2>
                    <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-slate-500">
                      <span>{isAr ? activeFundFeed?.fundNameAr : activeFundFeed?.fundNameEn}</span>
                      {activeFundFeed?.officialPortalUrl && (
                        <a
                          href={activeFundFeed.officialPortalUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-blue-600 hover:underline font-bold"
                        >
                          <span>{isAr ? 'صفحة البنك الرسمية' : 'Official Portal'}</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      {activeFundFeed?.mubasherUrl && (
                        <a
                          href={activeFundFeed.mubasherUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-violet-600 hover:underline font-bold"
                        >
                          <span>Mubasher</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {canManageFundNav && (
                      <>
                        <button
                          type="button"
                          disabled={isFetchingNav}
                          onClick={() => handleManualFetchNavOnline(activeFund.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          {isFetchingNav ? (
                            <PeacockLoader size="xxs" inline variant="royal" />
                          ) : (
                            <RefreshCw className="h-3.5 w-3.5" />
                          )}
                          <span>{isAr ? 'فحص السعر أونلاين (11 ص)' : 'Check NAV Online'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openNavConfirmationModal(activeFund, null, 'nav_revaluation')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-black cursor-pointer"
                        >
                          <TrendingUp className="h-3.5 w-3.5" />
                          <span>{isAr ? 'تحديث السعر / شراء أو استرداد' : 'Update NAV / Trade Units'}</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Pending 11 AM / Online Candidate Confirmation Banner */}
                {activeFund.pendingNavCandidate?.price && (
                  <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-xs font-black text-amber-950">
                        <Clock className="h-4 w-4 text-amber-700" />
                        <span>
                          {isAr
                            ? `تم جلب سعر مرشح: ${activeFund.pendingNavCandidate.price} ج.م بتاريخ نشر (${activeFund.pendingNavCandidate.asOfDate || 'غير مؤكد التاريخ'})`
                            : `Candidate Fetched: ${activeFund.pendingNavCandidate.price} EGP as of ${activeFund.pendingNavCandidate.asOfDate || 'Unverified Date'}`}
                        </span>
                      </div>
                      <p className="text-[11px] text-amber-800">
                        {activeFund.pendingNavCandidate.providerUsed} •{' '}
                        {activeFund.pendingNavCandidate.asOfDate &&
                        activeFund.pendingNavCandidate.asOfDate !== cairoToday
                          ? isAr
                            ? `تنبيه: التاريخ (${activeFund.pendingNavCandidate.asOfDate}) يختلف عن تاريخ اليوم (${cairoToday})`
                            : `Note: Date (${activeFund.pendingNavCandidate.asOfDate}) differs from today (${cairoToday})`
                          : isAr
                            ? 'يرجى التأكيد الصريح لتحديث الرصيد وسجل اليوم.'
                            : 'Confirm explicitly before updating balance and today’s ledger.'}
                      </p>
                    </div>
                    {canManageFundNav && (
                      <button
                        type="button"
                        onClick={() =>
                          openNavConfirmationModal(
                            activeFund,
                            activeFund.pendingNavCandidate,
                            'nav_revaluation'
                          )
                        }
                        className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black cursor-pointer"
                      >
                        {isAr ? 'مراجعة وتأكيد السعر والتاريخ' : 'Review & Confirm Date + Price'}
                      </button>
                    )}
                  </div>
                )}

                {/* KPIs */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                    <span className="text-[10px] font-bold text-slate-500 block">
                      {isAr ? 'عدد الوثائق المملوكة' : 'Held Units'}
                    </span>
                    <span className="font-mono font-black text-sm text-slate-900">
                      {Number(activeFund.heldUnits || 0).toLocaleString()}
                    </span>
                  </div>
                  <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                    <span className="text-[10px] font-bold text-slate-500 block">
                      {isAr ? 'آخر سعر وثيقة معتمد' : 'Last Verified Unit Price'}
                    </span>
                    <span className="font-mono font-black text-sm text-violet-700">
                      {Number(activeFund.currentUnitPrice || 0).toLocaleString()} EGP
                    </span>
                  </div>
                  <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                    <span className="text-[10px] font-bold text-slate-500 block">
                      {isAr ? 'تاريخ آخر تسعير' : 'Last NAV As-Of Date'}
                    </span>
                    <span className="font-mono font-black text-sm text-slate-800">
                      {activeFund.lastVerifiedNavDate || '—'}
                    </span>
                  </div>
                  <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                    <span className="text-[10px] font-bold text-slate-500 block">
                      {isAr ? 'القيمة الدفترية الحالية' : 'Book Valuation'}
                    </span>
                    <span className="font-mono font-black text-sm text-emerald-700">
                      {formatMoney(getAccountBookBalance(activeFund))}
                    </span>
                  </div>
                </div>

                {/* Daily NAV History Table (1 row per date) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-black text-slate-700 flex items-center gap-1.5">
                      <CalendarDays className="h-3.5 w-3.5 text-violet-600" />
                      <span>
                        {isAr
                          ? 'سجل تسعير الوثيقة اليومي (سجل واحد فقط لكل تاريخ)'
                          : 'Daily Unit Price History (1 Ledger Record Per Day)'}
                      </span>
                    </h3>
                    <button
                      type="button"
                      onClick={() => onOpenJournalForAccount(activeFund.id)}
                      className="text-[11px] font-bold text-blue-600 hover:underline cursor-pointer"
                    >
                      {isAr ? 'عرض حركات الصندوق بالسجل ←' : 'Inspect Ledger Rows →'}
                    </button>
                  </div>

                  <div
                    tabIndex={0}
                    role="region"
                    aria-label={isAr ? 'تاريخ أسعار الوثيقة' : 'Unit Price History'}
                    className="overflow-auto max-h-72 border border-slate-200 rounded-2xl"
                  >
                    <table className="w-full text-xs border-collapse">
                      <thead className="sticky top-0 bg-slate-100 text-slate-700">
                        <tr>
                          <th className="p-2.5 text-start font-black whitespace-nowrap">
                            {isAr ? 'التاريخ' : 'As-Of Date'}
                          </th>
                          <th className="p-2.5 text-end font-black whitespace-nowrap">
                            {isAr ? 'سعر الوثيقة' : 'Unit Price'}
                          </th>
                          <th className="p-2.5 text-end font-black whitespace-nowrap">
                            {isAr ? 'الوثائق' : 'Units'}
                          </th>
                          <th className="p-2.5 text-end font-black whitespace-nowrap">
                            {isAr ? 'إجمالي القيمة' : 'Market Value'}
                          </th>
                          <th className="p-2.5 text-end font-black whitespace-nowrap">
                            {isAr ? 'عائد اليوم (4010203)' : 'Daily Yield Delta'}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(activeFund.unitPriceHistory || []).length === 0 ? (
                          <tr>
                            <td colSpan={5} className="p-5 text-center text-slate-400 font-bold">
                              {isAr
                                ? 'لم يتم اعتماد تسعير يومي عبر الوحدة بعد.'
                                : 'No daily NAV updates confirmed yet.'}
                            </td>
                          </tr>
                        ) : (
                          activeFund.unitPriceHistory.map((h) => (
                            <tr key={h.date} className="hover:bg-slate-50">
                              <td className="p-2.5 font-mono font-bold whitespace-nowrap">{h.date}</td>
                              <td className="p-2.5 text-end font-mono font-bold whitespace-nowrap">
                                {Number(h.unitPrice || 0).toLocaleString()}
                              </td>
                              <td className="p-2.5 text-end font-mono whitespace-nowrap">
                                {Number(h.heldUnits || 0).toLocaleString()}
                              </td>
                              <td className="p-2.5 text-end font-mono font-bold whitespace-nowrap">
                                {formatMoney(h.marketValue)}
                              </td>
                              <td
                                className={`p-2.5 text-end font-mono font-black whitespace-nowrap ${
                                  Number(h.dailyGain || 0) >= 0 ? 'text-emerald-700' : 'text-rose-700'
                                }`}
                              >
                                {Number(h.dailyGain || 0) >= 0 ? '+' : ''}
                                {formatMoney(h.dailyGain)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Program Presets & Custom Builder Modal */}
      <FacilityProgramModal
        isOpen={programModalState.isOpen}
        targetAccount={programModalState.targetAccount}
        customPrograms={bankConfig?.facilityPrograms || []}
        onSaveCatalog={handleSaveProgramCatalog}
        onAssignToAccount={handleAssignProgramToAccount}
        onClose={() => setProgramModalState({ isOpen: false, targetAccount: null })}
        isAr={isAr}
      />

      {/* Native Modal 1: Loan Installment Payment & GL Split */}
      <dialog
        ref={loanPayDialogRef}
        closedby="any"
        aria-labelledby="loan-pay-dialog-title"
        className="m-auto w-[95vw] max-w-xl rounded-3xl p-0 bg-white text-slate-900 shadow-2xl border border-slate-200 overflow-hidden overscroll-contain backdrop:bg-slate-900/60 backdrop:backdrop-blur-xs"
        dir={isAr ? 'rtl' : 'ltr'}
      >
        <form onSubmit={handleSubmitLoanPayment} className="p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h1 id="loan-pay-dialog-title" className="text-sm font-black text-slate-900">
              {isAr ? 'سداد قسط قرض مع تقسيم القيد المحاسبي' : 'Post Loan Installment (Split GL)'}
            </h1>
            <button
              type="button"
              onClick={() => setLoanPayModal((p) => ({ ...p, isOpen: false }))}
              aria-label="Close"
              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {isAr ? 'الحساب الجاري المسدد منه (مرتب بالأولوية — اختياري للسداد المباشر)' : 'Funding Bank Account (Sorted by Priority — Optional)'}
              </label>
              <AdaptiveSelect
                options={[
                  { value: '', label: isAr ? '— اختر حساب السداد البنكي (أو اتركه فارغاً) —' : '— Select Funding Account (Optional) —' },
                  ...fundingAccounts.map((acc) => ({
                    value: acc.id,
                    label: `${getAccountDisplayName(acc, isAr)} (${formatMoney(getAccountBookBalance(acc))} ${acc.currency || 'EGP'})`,
                  })),
                ]}
                value={loanPayModal.fundingAccountId}
                onChange={(val) => setLoanPayModal((p) => ({ ...p, fundingAccountId: val || '' }))}
                placeholder={isAr ? '— اختر حساب السداد —' : '— Select Funding Account —'}
                isAr={isAr}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold"
              />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'الحالة بالسجل' : 'Ledger Status'}
                </label>
                <AdaptiveSelect
                  options={[
                    { value: 'not_yet', label: isAr ? 'لم يتم التنفيذ (Not Yet)' : 'Not Yet (Default)' },
                    { value: 'expected', label: isAr ? 'متوقع (Expected)' : 'Expected' },
                  ]}
                  value={loanPayModal.status}
                  onChange={(val) => setLoanPayModal((p) => ({ ...p, status: val || 'not_yet' }))}
                  isAr={isAr}
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'تاريخ الاستحقاق المتوقع' : 'Expected Due Date'}
                </label>
                <input
                  type="date"
                  required
                  value={loanPayModal.valueDate}
                  onChange={(e) => setLoanPayModal((p) => ({ ...p, valueDate: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {isAr ? 'رقم المرجع' : 'Reference #'}
                </label>
                <input
                  type="text"
                  value={loanPayModal.refNumber}
                  onChange={(e) => setLoanPayModal((p) => ({ ...p, refNumber: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5 bg-slate-50 p-3 rounded-2xl border border-slate-200">
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                  {isAr ? 'الأصل (20204)' : 'Principal (20204)'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={loanPayModal.principalAmount}
                  placeholder="0"
                  onChange={(e) => setLoanPayModal((p) => ({ ...p, principalAmount: e.target.value }))}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                  {isAr ? 'الفائدة (3020302)' : 'Interest (3020302)'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={loanPayModal.interestAmount}
                  placeholder="0"
                  onChange={(e) => setLoanPayModal((p) => ({ ...p, interestAmount: e.target.value }))}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-1">
                  {isAr ? 'مصاريف (3020301)' : 'Fees (3020301)'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={loanPayModal.feeAmount}
                  placeholder="0"
                  onChange={(e) => setLoanPayModal((p) => ({ ...p, feeAmount: e.target.value }))}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-mono font-bold"
                />
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200 text-[11px] font-bold text-blue-900 flex items-center justify-between">
              <span>{isAr ? 'إجمالي المبلغ المنصرف (قيد متوازن):' : 'Total Outflow (Balanced GL):'}</span>
              <span className="font-mono font-black">
                {formatMoney(
                  Number(loanPayModal.principalAmount || 0) +
                    Number(loanPayModal.interestAmount || 0) +
                    Number(loanPayModal.feeAmount || 0)
                )}{' '}
                EGP
              </span>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {isAr ? 'البيان' : 'Description'}
              </label>
              <input
                type="text"
                value={loanPayModal.description}
                onChange={(e) => setLoanPayModal((p) => ({ ...p, description: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setLoanPayModal((p) => ({ ...p, isOpen: false }))}
              className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={loanPayModal.isSubmitting}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black cursor-pointer disabled:opacity-50"
            >
              {loanPayModal.isSubmitting
                ? isAr
                  ? 'جاري الإدراج...'
                  : 'Scheduling...'
                : isAr
                  ? 'إدراج في سجل الحركات البنكية'
                  : 'Schedule in Bank Journal'}
            </button>
          </div>
        </form>
      </dialog>

      {/* Native Modal 2: Daily Investment Fund NAV Confirmation & Buy/Redeem */}
      <dialog
        ref={navDialogRef}
        closedby="any"
        aria-labelledby="nav-confirm-dialog-title"
        className="m-auto w-[95vw] max-w-xl rounded-3xl p-0 bg-white text-slate-900 shadow-2xl border border-slate-200 overflow-hidden overscroll-contain backdrop:bg-slate-900/60 backdrop:backdrop-blur-xs"
        dir={isAr ? 'rtl' : 'ltr'}
      >
        <form onSubmit={handleConfirmApplyNav} className="p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h1 id="nav-confirm-dialog-title" className="text-sm font-black text-slate-900">
              {isAr
                ? `اعتماد سعر وثيقة / حركة صندوق: ${activeFund ? getAccountDisplayName(activeFund, true) : ''}`
                : `Confirm Daily Fund NAV / Trade: ${activeFund ? getAccountDisplayName(activeFund, false) : ''}`}
            </h1>
            <button
              type="button"
              onClick={() => setNavModal((p) => ({ ...p, isOpen: false }))}
              aria-label="Close"
              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Operation mode selector */}
          <div className="grid grid-cols-3 gap-2">
            {[
              { id: 'nav_revaluation', labelAr: 'تقييم سعر اليوم (NAV)', labelEn: 'Daily NAV Update', icon: TrendingUp },
              { id: 'buy_units', labelAr: 'اكتتاب / شراء وثائق', labelEn: 'Buy Units', icon: ArrowDownLeft },
              { id: 'sell_units', labelAr: 'استرداد / بيع وثائق', labelEn: 'Redeem Units', icon: ArrowUpRight },
            ].map((m) => {
              const Icon = m.icon;
              const selected = navModal.actionType === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setNavModal((p) => ({ ...p, actionType: m.id }))}
                  className={`flex items-center justify-center gap-1.5 p-2 rounded-xl border text-[11px] font-bold cursor-pointer ${
                    selected
                      ? 'bg-violet-600 text-white border-violet-600'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{isAr ? m.labelAr : m.labelEn}</span>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {isAr ? 'تاريخ التسعير (As-Of Date) *' : 'Published As-Of Date *'}
              </label>
              <input
                type="date"
                required
                max={cairoToday}
                value={navModal.asOfDate}
                onChange={(e) =>
                  setNavModal((p) => ({
                    ...p,
                    asOfDate: e.target.value,
                    confirmedExplicitDate: false,
                  }))
                }
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono font-bold"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {isAr ? 'سعر الوثيقة (EGP) *' : 'Unit Price (EGP) *'}
              </label>
              <input
                type="number"
                placeholder="0"
                step="0.0001"
                required
                autofocus
                value={navModal.unitPrice}
                onChange={(e) =>
                  setNavModal((p) => ({
                    ...p,
                    unitPrice: e.target.value,
                    confirmedExplicitDate: false,
                  }))
                }
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono font-bold"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {navModal.actionType === 'nav_revaluation'
                  ? isAr
                    ? 'إجمالي الوثائق المملوكة'
                    : 'Total Held Units'
                  : isAr
                    ? 'عدد وثائق العملية'
                    : 'Trade Units Qty'}
              </label>
              <input
                type="number"
                placeholder="0"
                step="0.0001"
                required
                value={
                  navModal.actionType === 'nav_revaluation'
                    ? navModal.heldUnitsOverride
                    : navModal.unitDelta
                }
                onChange={(e) =>
                  setNavModal((p) => ({
                    ...p,
                    [navModal.actionType === 'nav_revaluation' ? 'heldUnitsOverride' : 'unitDelta']:
                      e.target.value,
                  }))
                }
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono font-bold"
              />
            </div>
          </div>

          {navModal.actionType !== 'nav_revaluation' && (
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {isAr
                  ? 'الحساب الجاري المقابل للشراء / الاسترداد (مرتب بالأولوية) *'
                  : 'Counterpart Funding Current Account (Sorted) *'}
              </label>
              <AdaptiveSelect
                options={[
                  { value: '', label: isAr ? '— اختر الحساب البنكي —' : '— Select Account —' },
                  ...fundingAccounts.map((acc) => ({
                    value: acc.id,
                    label: `${getAccountDisplayName(acc, isAr)} (${formatMoney(getAccountBookBalance(acc))} ${acc.currency || 'EGP'})`,
                  })),
                ]}
                value={navModal.fundingAccountId}
                onChange={(val) => setNavModal((p) => ({ ...p, fundingAccountId: val || '' }))}
                placeholder={isAr ? '— اختر الحساب البنكي —' : '— Select Account —'}
                isAr={isAr}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold"
              />
            </div>
          )}

          {/* Strict Explicit Confirmation Callout */}
          <div className="p-3.5 rounded-2xl bg-violet-50 border border-violet-200 space-y-2">
            <div className="text-[11px] text-violet-900 font-bold">
              {isAr
                ? 'قاعدة السجل الواحد يومياً: سيتم إنشاء سجل حركة عائد واحد فقط لهذا التاريخ، وإذا وُجد سجل لنفس التاريخ سيتم تحديثه تلقائياً دون تكرار.'
                : 'Single-Per-Day Rule: At most ONE revaluation ledger entry exists per date; same-day updates cleanly update the same record.'}
            </div>
            <label className="flex items-start gap-2.5 text-xs font-black text-slate-900 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={navModal.confirmedExplicitDate}
                onChange={(e) =>
                  setNavModal((p) => ({ ...p, confirmedExplicitDate: e.target.checked }))
                }
                className="mt-0.5 rounded border-violet-400 text-violet-600"
              />
              <span>
                {isAr
                  ? `أؤكد أن سعر الوثيقة (${navModal.unitPrice || '0'} ج.م) يخص تاريخ (${navModal.asOfDate}) تحديداً، وأوافق على تحديث رصيد الصندوق والدفتر.`
                  : `I explicitly confirm Unit Price ${navModal.unitPrice || '0'} EGP as of ${navModal.asOfDate} to apply to the ledger.`}
              </span>
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setNavModal((p) => ({ ...p, isOpen: false }))}
              className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={navModal.isSubmitting || !navModal.confirmedExplicitDate}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-black cursor-pointer disabled:opacity-50"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>
                {navModal.isSubmitting
                  ? isAr
                    ? 'جاري التنفيذ...'
                    : 'Applying...'
                  : isAr
                    ? 'تأكيد وتحديث الرصيد اليومي'
                    : 'Confirm & Update Daily Ledger'}
              </span>
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}

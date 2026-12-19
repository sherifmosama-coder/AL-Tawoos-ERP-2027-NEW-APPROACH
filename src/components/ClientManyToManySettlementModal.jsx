import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';
import {
  X,
  Handshake,
  Landmark,
  Banknote,
  Wallet,
  Percent,
  Receipt,
  Clock,
  CheckSquare,
  Square,
  Sparkles,
  History,
  RotateCcw,
  ExternalLink,
  AlertTriangle,
  CheckCircle2,
  ArrowRightLeft,
} from 'lucide-react';
import PeacockLoader from './PeacockLoader';
import AdaptiveSelect from './banks/AdaptiveSelect';
import { useNotification } from '../context/NotificationContext';
import { round2 } from '../utils/clientContractsEngine';
import { sortBankAccountsCurrentNonCpsFirst, getAccountDisplayName } from '../utils/bankEngine';
import {
  isClientBankReceipt,
  isClientCashReceipt,
  resolveTxUnallocatedAmount,
} from '../utils/duesSyncHelpers';

export default function ClientManyToManySettlementModal({
  isOpen,
  onClose,
  initialClientId = '',
  initialTab = 'settle',
  clients = [],
  bankAccounts = [],
  bankTransactions = [],
  cashTransactions = [],
  clientAdvances = [],
  openInvoiceRecords = [],
  openDeductionVouchers = [],
  clientSettlements = [],
  currentUser,
  isAr = true,
}) {
  const { toast, showAlert } = useNotification();

  const [activeTab, setActiveTab] = useState(initialTab || 'settle'); // 'settle' | 'prepare' | 'history'
  const [selectedClientId, setSelectedClientId] = useState(initialClientId || '');
  const [settlementDate, setSettlementDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');

  // Selected source amounts keyed by `${type}::${id}` -> string/number
  const [selectedSources, setSelectedSources] = useState({});
  // Selected deduction amounts keyed by deductionId -> string/number
  const [selectedDeductions, setSelectedDeductions] = useState({});
  // Selected target invoice amounts keyed by docId -> string/number
  const [selectedTargets, setSelectedTargets] = useState({});

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [reversingId, setReversingId] = useState('');
  const [reverseReasonMap, setReverseReasonMap] = useState({});
  const [confirmReverseId, setConfirmReverseId] = useState('');

  // Optional auto-placed Bank Draft config inside 'prepare' tab
  const [prepareMode, setPrepareMode] = useState('prepared_for_treasury'); // 'prepared_for_treasury' | 'direct_bank_draft'
  const [prepBankId, setPrepBankId] = useState('');
  const [prepMethod, setPrepMethod] = useState('cheque'); // 'cheque' | 'transfer'
  const [prepRefNumber, setPrepRefNumber] = useState('');
  const [prepChequeDueDate, setPrepChequeDueDate] = useState('');

  const sortedActiveBanks = useMemo(
    () => sortBankAccountsCurrentNonCpsFirst((bankAccounts || []).filter((b) => !b.isDeleted && b.isActive !== false)),
    [bankAccounts]
  );

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab || 'settle');
    setSelectedClientId(initialClientId || clients[0]?.id || '');
    setSettlementDate(new Date().toISOString().slice(0, 10));
    setNotes('');
    setSelectedSources({});
    setSelectedDeductions({});
    setSelectedTargets({});
    setConfirmReverseId('');
    setReverseReasonMap({});
    setPrepareMode('prepared_for_treasury');
    setPrepBankId(sortedActiveBanks[0]?.id || '');
    setPrepMethod('cheque');
    setPrepRefNumber('');
    setPrepChequeDueDate('');
  }, [isOpen, initialClientId]);

  // Reset selections when switching client inside the modal
  const handleClientSwitch = (nextCid) => {
    setSelectedClientId(nextCid);
    setSelectedSources({});
    setSelectedDeductions({});
    setSelectedTargets({});
  };

  const clientObj = useMemo(
    () => clients.find((c) => c.id === selectedClientId) || null,
    [clients, selectedClientId]
  );
  const clientName =
    (isAr
      ? clientObj?.tradeNameAr || clientObj?.nameAr || clientObj?.name
      : clientObj?.tradeNameEn || clientObj?.tradeNameAr || clientObj?.name) || selectedClientId;

  // Build Pools for selectedClientId
  const clearedBankReceipts = useMemo(() => {
    if (!selectedClientId) return [];
    return (bankTransactions || [])
      .filter((t) => {
        if (!isClientBankReceipt(t) || t.status !== 'done') return false;
        const cid = String(t.clientAllocation?.clientId || t.partnerId || '').trim();
        return cid === selectedClientId;
      })
      .map((t) => {
        const gross = round2(Number(t.debit) || 0);
        const avail = resolveTxUnallocatedAmount(t, gross);
        return { ...t, grossAmount: gross, availableAmount: avail };
      })
      .filter((t) => t.availableAmount > 0.01)
      .sort((a, b) => String(a.valueDate || a.postingDate || '').localeCompare(String(b.valueDate || b.postingDate || '')));
  }, [bankTransactions, selectedClientId]);

  const awaitingClearingBankReceipts = useMemo(() => {
    if (!selectedClientId) return [];
    return (bankTransactions || []).filter((t) => {
      if (!isClientBankReceipt(t) || !['not_yet', 'expected'].includes(t.status)) return false;
      const cid = String(t.clientAllocation?.clientId || t.partnerId || '').trim();
      return cid === selectedClientId;
    });
  }, [bankTransactions, selectedClientId]);

  const postedCashCollections = useMemo(() => {
    if (!selectedClientId) return [];
    return (cashTransactions || [])
      .filter((v) => {
        if (!isClientCashReceipt(v) || v.status !== 'posted') return false;
        const cid = v.clientAllocation?.clientId || v.subAccountId || '';
        return cid === selectedClientId;
      })
      .map((v) => {
        const gross = round2(Number(v.amountInEGP ?? v.amount) || 0);
        const avail = resolveTxUnallocatedAmount(v, gross);
        return { ...v, grossAmount: gross, availableAmount: avail };
      })
      .filter((v) => v.availableAmount > 0.01)
      .sort((a, b) => String(a.date || a.createdAt || '').localeCompare(String(b.date || b.createdAt || '')));
  }, [cashTransactions, selectedClientId]);

  const pendingApprovalCashCollections = useMemo(() => {
    if (!selectedClientId) return [];
    return (cashTransactions || []).filter((v) => {
      if (!isClientCashReceipt(v) || v.status !== 'pending_approval') return false;
      const cid = v.clientAllocation?.clientId || v.subAccountId || '';
      return cid === selectedClientId;
    });
  }, [cashTransactions, selectedClientId]);

  const openAdvances = useMemo(() => {
    if (!selectedClientId) return [];
    return (clientAdvances || [])
      .filter(
        (a) =>
          a.clientId === selectedClientId &&
          !['reversed', 'closed', 'applied'].includes(a.status) &&
          Number(a.remainingAmount) > 0.01
      )
      .sort((a, b) => String(a.date || a.createdAt || '').localeCompare(String(b.date || b.createdAt || '')));
  }, [clientAdvances, selectedClientId]);

  const clientDeductions = useMemo(() => {
    if (!selectedClientId) return [];
    return (openDeductionVouchers || []).filter(
      (d) => d.clientId === selectedClientId && Number(d.remainingAmount) > 0.01
    );
  }, [openDeductionVouchers, selectedClientId]);

  const clientInvoices = useMemo(() => {
    if (!selectedClientId) return [];
    return (openInvoiceRecords || [])
      .filter((inv) => inv.clientId === selectedClientId && Number(inv.remainingAmount) > 0.01)
      .sort((a, b) => String(a.dueDate || a.invoiceDate || '').localeCompare(String(b.dueDate || b.invoiceDate || '')));
  }, [openInvoiceRecords, selectedClientId]);

  const historyList = useMemo(() => {
    if (!selectedClientId) return [];
    return (clientSettlements || [])
      .filter((s) => s.clientId === selectedClientId)
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }, [clientSettlements, selectedClientId]);

  // Totals calculation
  const totals = useMemo(() => {
    const receiptsAndAdv = round2(
      Object.values(selectedSources).reduce((s, val) => s + (Number(val) || 0), 0)
    );
    const dedTotal = round2(
      Object.values(selectedDeductions).reduce((s, val) => s + (Number(val) || 0), 0)
    );
    const availableTotal = round2(receiptsAndAdv + dedTotal);
    const targetTotal = round2(
      Object.values(selectedTargets).reduce((s, val) => s + (Number(val) || 0), 0)
    );
    const diff = round2(availableTotal - targetTotal);
    return {
      receiptsAndAdv,
      dedTotal,
      availableTotal,
      targetTotal,
      diff,
      isMatched: availableTotal > 0.01 && Math.abs(diff) <= 0.05,
    };
  }, [selectedSources, selectedDeductions, selectedTargets]);

  const toggleSource = (key, maxAvail) => {
    setSelectedSources((prev) => {
      const next = { ...prev };
      if (next[key] !== undefined) {
        delete next[key];
      } else {
        next[key] = round2(maxAvail);
      }
      return next;
    });
  };

  const updateSourceAmount = (key, rawVal, maxAvail) => {
    const num = Math.max(0, Math.min(Number(rawVal) || 0, maxAvail));
    setSelectedSources((prev) => ({ ...prev, [key]: round2(num) }));
  };

  const toggleDeduction = (dedId, maxAvail) => {
    setSelectedDeductions((prev) => {
      const next = { ...prev };
      if (next[dedId] !== undefined) {
        delete next[dedId];
      } else {
        next[dedId] = round2(maxAvail);
      }
      return next;
    });
  };

  const updateDeductionAmount = (dedId, rawVal, maxAvail) => {
    const num = Math.max(0, Math.min(Number(rawVal) || 0, maxAvail));
    setSelectedDeductions((prev) => ({ ...prev, [dedId]: round2(num) }));
  };

  const toggleTargetInvoice = (inv) => {
    setSelectedTargets((prev) => {
      const next = { ...prev };
      if (next[inv.id] !== undefined) {
        delete next[inv.id];
      } else {
        // Default to remaining needed from pool if pool > targetSum, else full remainingAmount
        const currentTargetsSum = round2(Object.values(next).reduce((s, v) => s + (Number(v) || 0), 0));
        const poolLeft = round2(Math.max(0, totals.availableTotal - currentTargetsSum));
        const suggested = poolLeft > 0 ? Math.min(inv.remainingAmount, poolLeft) : inv.remainingAmount;
        next[inv.id] = round2(suggested);
      }
      return next;
    });
  };

  const updateTargetAmount = (inv, rawVal) => {
    const num = Math.max(0, Math.min(Number(rawVal) || 0, inv.remainingAmount));
    setSelectedTargets((prev) => ({ ...prev, [inv.id]: round2(num) }));
  };

  // FIFO Auto-Distribute Available Pool across Open Invoices (due date oldest first)
  const handleAutoDistributeFifo = () => {
    if (totals.availableTotal <= 0.01) {
      toast.info(
        isAr
          ? 'اختر أولاً إيصالاً بنكياً أو نقدياً أو دفعة مقدمة أو خصماً تعاقدياً.'
          : 'Select at least one receipt, advance, or contract deduction first.'
      );
      return;
    }
    let pool = totals.availableTotal;
    const nextTargets = {};
    // If user already checked specific invoices, distribute among checked ones first; else distribute FIFO over all open
    const checkedIds = Object.keys(selectedTargets);
    const orderedCandidates =
      checkedIds.length > 0
        ? clientInvoices.filter((inv) => checkedIds.includes(inv.id))
        : clientInvoices;

    for (const inv of orderedCandidates) {
      if (pool <= 0.009) break;
      const take = round2(Math.min(pool, inv.remainingAmount));
      if (take > 0.009) {
        nextTargets[inv.id] = take;
        pool = round2(pool - take);
      }
    }
    setSelectedTargets(nextTargets);
  };

  const handleSubmitSettlement = async () => {
    if (!selectedClientId) return;
    if (!totals.isMatched) {
      showAlert(
        isAr ? 'عدم تطابق المبالغ' : 'Allocation Mismatch',
        isAr
          ? `يجب أن يتساوى إجمالي المصادر (${totals.availableTotal.toLocaleString()} ج.م) مع إجمالي المخصص للفواتير (${totals.targetTotal.toLocaleString()} ج.م).`
          : `Total Sources (${totals.availableTotal.toLocaleString()} EGP) must match Target Invoice Allocations (${totals.targetTotal.toLocaleString()} EGP).`
      );
      return;
    }

    const sourcesPayload = Object.entries(selectedSources)
      .filter(([, amt]) => Number(amt) > 0)
      .map(([key, amt]) => {
        const [sourceType, sourceId] = key.split('::');
        return { sourceType, sourceId, amount: round2(Number(amt)) };
      });

    const deductionsPayload = Object.entries(selectedDeductions)
      .filter(([, amt]) => Number(amt) > 0)
      .map(([deductionId, amt]) => {
        const dObj = clientDeductions.find((d) => d.id === deductionId || d.voucherCode === deductionId);
        return {
          deductionId,
          voucherCode: dObj?.voucherCode || deductionId,
          amount: round2(Number(amt)),
          baseDoc: dObj && dObj.isPersisted === false ? dObj : null,
        };
      });

    const targetsPayload = Object.entries(selectedTargets)
      .filter(([, amt]) => Number(amt) > 0)
      .map(([docId, amt]) => ({ docId, amount: round2(Number(amt)) }));

    setIsSubmitting(true);
    try {
      const fn = httpsCallable(functions, 'financeApplyClientManyToManySettlement');
      const res = await fn({
        clientId: selectedClientId,
        clientName,
        settlementDate,
        notes,
        sources: sourcesPayload,
        deductions: deductionsPayload,
        targets: targetsPayload,
        currentUser: currentUser
          ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr }
          : null,
      });
      const stlId = res?.data?.settlement?.id || 'STL';
      toast.success(
        isAr
          ? `تم تنفيذ التسوية (${stlId}) بمبلغ ${totals.targetTotal.toLocaleString()} ج.م بنجاح!`
          : `Settlement ${stlId} for ${totals.targetTotal.toLocaleString()} EGP posted!`
      );
      setSelectedSources({});
      setSelectedDeductions({});
      setSelectedTargets({});
      setNotes('');
      setActiveTab('history');
    } catch (err) {
      console.error('M2M settlement failed:', err);
      showAlert(isAr ? 'خطأ في التسوية' : 'Settlement Error', err.message || 'Settlement failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitPreparedCollection = async () => {
    const itemsPayload = Object.entries(selectedTargets)
      .filter(([, amt]) => Number(amt) > 0)
      .map(([docId, amt]) => ({ docId, amount: round2(Number(amt)) }));

    if (!selectedClientId || itemsPayload.length === 0) {
      showAlert(
        isAr ? 'بيانات غير مكتملة' : 'Missing Selection',
        isAr ? 'يرجى اختيار العميل وفاتورة واحدة على الأقل بمبلغ موجب.' : 'Select a client and at least one invoice with positive amount.'
      );
      return;
    }
    if (prepareMode === 'direct_bank_draft' && !prepBankId) {
      showAlert(
        isAr ? 'اختر الحساب البنكي' : 'Bank Account Required',
        isAr ? 'يرجى اختيار الحساب البنكي لإيداع مسودة التحصيل فيه.' : 'Select a Bank Account for the Draft bank collection.'
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const fn = httpsCallable(functions, 'financePrepareClientCollectionVoucher');
      const res = await fn({
        clientId: selectedClientId,
        clientName,
        collectionDate: settlementDate,
        notes,
        items: itemsPayload,
        mode: prepareMode,
        sourceBankId: prepareMode === 'direct_bank_draft' ? prepBankId : '',
        paymentMethod: prepareMode === 'direct_bank_draft' ? prepMethod : '',
        chequeNumber: prepareMode === 'direct_bank_draft' && prepMethod === 'cheque' ? prepRefNumber : '',
        transferRefNumber: prepareMode === 'direct_bank_draft' && prepMethod === 'transfer' ? prepRefNumber : '',
        chequeDueDate: prepareMode === 'direct_bank_draft' && prepMethod === 'cheque' ? prepChequeDueDate : '',
        currentUser: currentUser
          ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr }
          : null,
      });
      const batchId = res?.data?.batchId || 'COL-PREP';
      const linkedBankTxId = res?.data?.linkedBankTxId || '';
      toast.success(
        linkedBankTxId
          ? isAr
            ? `تم إعداد التحصيل (${batchId}) وإدراج مسودة بالبنك (${linkedBankTxId}) بحالة Draft للمراجعة ✓`
            : `Prepared Collection (${batchId}) & placed Draft bank record (${linkedBankTxId}) in Banks ✓`
          : isAr
            ? `تم إعداد إذن التحصيل (${batchId}) بمبلغ ${totals.targetTotal.toLocaleString()} ج.م — متاح الآن للاختيار في الخزينة والبنوك.`
            : `Prepared Collection Voucher (${batchId}) for ${totals.targetTotal.toLocaleString()} EGP — ready in Cash Safes & Banks.`
      );
      onClose();
    } catch (err) {
      console.error('Prepare client collection failed:', err);
      showAlert(
        isAr ? 'خطأ في الإعداد' : 'Prepare Failed',
        err?.message || (isAr ? 'تعذر إعداد إذن التحصيل.' : 'Failed to prepare collection voucher.')
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReverseSettlement = async (stlId) => {
    const reason = String(reverseReasonMap[stlId] || '').trim();
    if (!reason) {
      showAlert(
        isAr ? 'سبب العكس مطلوب' : 'Reason Required',
        isAr ? 'يرجى إدخال سبب عكس التسوية قبل التأكيد.' : 'Please enter a reversal reason.'
      );
      return;
    }
    setReversingId(stlId);
    try {
      const fn = httpsCallable(functions, 'financeReverseClientManyToManySettlement');
      await fn({
        settlementId: stlId,
        reason,
        currentUser: currentUser
          ? { id: currentUser.id, name: currentUser.name, nameAr: currentUser.nameAr }
          : null,
      });
      toast.success(isAr ? `تم عكس التسوية ${stlId} وإعادة الأرصدة.` : `Reversed settlement ${stlId}.`);
      setConfirmReverseId('');
    } catch (err) {
      showAlert(isAr ? 'فشل العكس' : 'Reversal Failed', err.message || 'Failed to reverse settlement.');
    } finally {
      setReversingId('');
    }
  };

  if (!isOpen) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
      dir={isAr ? 'rtl' : 'ltr'}
    >
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-6xl max-h-[94vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="bg-slate-900 text-white px-5 py-4 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-300">
              <ArrowRightLeft className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-black text-sm sm:text-base">
                {isAr
                  ? 'مركز تسوية وتخصيص تحصيلات العملاء (Many-to-Many)'
                  : 'Client Collections & Invoices Many-to-Many Settlement'}
              </h3>
              <p className="text-[11px] text-slate-300 font-medium">
                {isAr
                  ? 'ربط شيكات/تحويلات منفذة + تحصيلات نقدية + دفعات مقدمة + خصومات عقود مع فاتورة أو عدة فواتير مفتوحة'
                  : 'Match Cleared Bank Receipts + Posted Cash + Customer Advances + Contract Deductions against 1..N Open Invoices'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex bg-slate-800 rounded-xl p-1 text-xs font-bold">
              <button
                type="button"
                onClick={() => setActiveTab('settle')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                  activeTab === 'settle' ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                {isAr ? 'تخصيص وتسوية' : 'Allocate & Settle'}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('prepare')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                  activeTab === 'prepare' ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                {isAr ? 'إعداد إذن تحصيل (مُجهز)' : 'Prepare Voucher'}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('history')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1 ${
                  activeTab === 'history' ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span>
                  {isAr ? 'السجل والعكس' : 'History'} ({historyList.length})
                </span>
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Client & Date Strip */}
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 grid grid-cols-1 md:grid-cols-12 gap-3 items-end shrink-0">
          <div className="md:col-span-5">
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {isAr ? 'العميل المستهدف للتسوية *' : 'Target Client *'}
            </label>
            <AdaptiveSelect
              options={clients.map((c) => ({
                value: c.id,
                label: isAr
                  ? c.tradeNameAr || c.nameAr || c.name || c.id
                  : c.tradeNameEn || c.tradeNameAr || c.name || c.id,
                sublabel: c.id,
              }))}
              value={selectedClientId}
              onChange={handleClientSwitch}
              placeholder={isAr ? 'اختر العميل...' : 'Select client...'}
              isAr={isAr}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900"
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {isAr ? 'تاريخ التسوية' : 'Settlement Date'}
            </label>
            <input
              type="date"
              value={settlementDate}
              onChange={(e) => setSettlementDate(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-mono font-bold"
            />
          </div>

          <div className="md:col-span-4">
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              {isAr ? 'ملاحظات المطابقة (اختياري)' : 'Settlement Notes (Optional)'}
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={isAr ? 'بيان التسوية أو رقم حافظة التوريد...' : 'Reconciliation remarks...'}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-semibold"
            />
          </div>
        </div>

        {/* Body */}
        {activeTab === 'settle' || activeTab === 'prepare' ? (
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            {/* Dual-Pane M2M Split */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {activeTab === 'prepare' ? (
                <div className="lg:col-span-4 space-y-3">
                  <div className="bg-indigo-50/80 border border-indigo-200 rounded-2xl p-4 space-y-2.5 text-xs text-indigo-950">
                    <div className="font-black text-sm text-indigo-900 flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
                      <span>{isAr ? 'إعداد إذن تحصيل عميل مُجهز' : 'Prepare Client Collection Voucher'}</span>
                    </div>
                    <p className="text-[11px] leading-relaxed text-indigo-900/90 font-semibold">
                      {isAr
                        ? 'اختر فواتير العميل وحدد المبلغ المقرر تحصيله لكل فاتورة لإصدار إذن تحصيل مُجهز (COL-PREP). يمكن لمسؤول الخزينة أو البنك اختيار هذا الإذن عند استلام النقدية أو الشيك/التحويل، أما أي تحصيل يُسجل بدون إذن تحصيل فيُعتبر دفعة مقدمة (2020205) حتى ربطه هنا لاحقاً.'
                        : 'Select client invoices and confirm expected collection amounts per invoice to issue a Prepared Collection Voucher (COL-PREP). Safe & Bank operators can pick it up when receiving cash, transfer, or cheque.'}
                    </p>
                    <div className="pt-2 border-t border-indigo-200/70 space-y-2">
                      <label className="block text-[11px] font-black text-indigo-900">
                        {isAr ? 'وجهة التسجيل:' : 'Placement Mode:'}
                      </label>
                      <div className="grid grid-cols-1 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPrepareMode('prepared_for_treasury')}
                          className={`px-3 py-2 rounded-xl border text-start text-[11px] font-bold transition cursor-pointer ${
                            prepareMode === 'prepared_for_treasury'
                              ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                              : 'bg-white text-slate-700 border-indigo-200 hover:bg-indigo-100/50'
                          }`}
                        >
                          {isAr ? '١. إذن مُجهز مفتوح (تُختار الخزينة أو البنك لاحقاً)' : '1. Open Prepared Voucher (Pick Safe/Bank later)'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPrepareMode('direct_bank_draft')}
                          className={`px-3 py-2 rounded-xl border text-start text-[11px] font-bold transition cursor-pointer ${
                            prepareMode === 'direct_bank_draft'
                              ? 'bg-violet-600 text-white border-violet-600 shadow-2xs'
                              : 'bg-white text-slate-700 border-indigo-200 hover:bg-indigo-100/50'
                          }`}
                        >
                          {isAr ? '٢. إدراج تلقائي بالبنك كمسودة (Draft للمراجعة)' : '2. Auto-place in Bank as Draft (Needs Review)'}
                        </button>
                      </div>

                      {prepareMode === 'direct_bank_draft' && (
                        <div className="bg-white border border-violet-200 rounded-xl p-3 space-y-2.5 text-[11px]">
                          <div>
                            <label className="block font-bold text-slate-700 mb-1">
                              {isAr ? 'الحساب البنكي:' : 'Target Bank Account:'} *
                            </label>
                            <AdaptiveSelect
                              options={sortedActiveBanks.map((b) => ({
                                value: b.id,
                                label: getAccountDisplayName(b, isAr),
                                sublabel: b.currency || 'EGP',
                              }))}
                              value={prepBankId}
                              onChange={(val) => setPrepBankId(val || '')}
                              placeholder={isAr ? 'اختر البنك...' : 'Select Bank...'}
                              isAr={isAr}
                              className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-bold text-slate-900"
                            />
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block font-bold text-slate-700 mb-1">{isAr ? 'النوع:' : 'Method:'}</label>
                              <select
                                value={prepMethod}
                                onChange={(e) => setPrepMethod(e.target.value)}
                                className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-bold text-slate-800"
                              >
                                <option value="cheque">{isAr ? 'شيك وارد' : 'Cheque In'}</option>
                                <option value="transfer">{isAr ? 'تحويل بنكي' : 'Transfer In'}</option>
                              </select>
                            </div>
                            <div>
                              <label className="block font-bold text-slate-700 mb-1">
                                {prepMethod === 'cheque' ? (isAr ? 'رقم الشيك (اختياري الآن):' : 'Cheque # (Opt):') : (isAr ? 'مرجع التحويل:' : 'Transfer Ref:')}
                              </label>
                              <input
                                type="text"
                                value={prepRefNumber}
                                onChange={(e) => setPrepRefNumber(e.target.value)}
                                placeholder={isAr ? 'يُستكمل قبل الاعتماد' : 'Fill before finalizing'}
                                className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-mono font-bold"
                              />
                            </div>
                          </div>

                          {prepMethod === 'cheque' && (
                            <div>
                              <label className="block font-bold text-slate-700 mb-1">
                                {isAr ? 'تاريخ استحقاق الشيك:' : 'Cheque Due Date:'}
                              </label>
                              <input
                                type="date"
                                value={prepChequeDueDate}
                                onChange={(e) => setPrepChequeDueDate(e.target.value)}
                                className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-mono"
                              />
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="pt-2 border-t border-indigo-200/70 flex items-center justify-between font-bold">
                      <span>{isAr ? 'صافي إذن التحصيل:' : 'Prepared Total:'}</span>
                      <span className="font-mono font-black text-indigo-800 text-sm">
                        {totals.targetTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })} EGP
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                /* LEFT PANE: RECEIPTS, ADVANCES & DEDUCTIONS POOL (5 cols) */
                <div className="lg:col-span-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-black text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                    <Wallet className="w-4 h-4 text-emerald-600" />
                    <span>{isAr ? '١. مصادر السداد والخصومات المتاحة' : '1. Available Payment Sources & Deductions'}</span>
                  </h4>
                  <span className="text-xs font-mono font-black text-emerald-700">
                    {totals.availableTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })} EGP
                  </span>
                </div>

                {/* A. Cleared Bank Receipts */}
                <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                  <div className="px-3.5 py-2 bg-sky-50/80 border-b border-sky-100 flex items-center justify-between text-[11px] font-extrabold text-sky-900">
                    <span className="flex items-center gap-1.5">
                      <Landmark className="w-3.5 h-3.5 text-sky-600" />
                      {isAr ? 'تحصيلات وشيكات بنكية منفذة (Done)' : 'Cleared Bank Receipts (Done)'}
                    </span>
                    <span className="font-mono">{clearedBankReceipts.length}</span>
                  </div>
                  {clearedBankReceipts.length === 0 ? (
                    <div className="p-3 text-[11px] text-slate-400 text-center">
                      {isAr ? 'لا توجد حركات بنكية منفذة غير مخصصة لهذا العميل' : 'No unallocated cleared bank receipts'}
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-48 overflow-y-auto">
                      {clearedBankReceipts.map((tx) => {
                        const key = `bank_tx::${tx.id}`;
                        const isChecked = selectedSources[key] !== undefined;
                        return (
                          <div key={tx.id} className={`p-2.5 flex items-center justify-between gap-2 text-xs ${isChecked ? 'bg-sky-50/50' : ''}`}>
                            <button
                              type="button"
                              onClick={() => toggleSource(key, tx.availableAmount)}
                              className="flex items-start gap-2 text-start flex-1 min-w-0 cursor-pointer"
                            >
                              {isChecked ? (
                                <CheckSquare className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                              ) : (
                                <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                              )}
                              <div className="min-w-0">
                                <div className="font-mono font-bold text-slate-900 truncate">
                                  {tx.id} {tx.refNumber || tx.chequeSerial ? `• #${tx.refNumber || tx.chequeSerial}` : ''}
                                </div>
                                <div className="text-[10px] text-slate-500 truncate">
                                  {tx.bankAccountNameAr || tx.bankAccountId} • {tx.valueDate || tx.postingDate}
                                </div>
                                <div className="text-[10px] font-mono text-sky-700 font-bold">
                                  {isAr ? 'متاح:' : 'Avail:'} {tx.availableAmount.toLocaleString()} / {tx.grossAmount.toLocaleString()}
                                </div>
                              </div>
                            </button>
                            {isChecked && (
                              <input
                                type="number"
                                placeholder="0"
                                step="0.01"
                                min="0"
                                max={tx.availableAmount}
                                value={selectedSources[key]}
                                onChange={(e) => updateSourceAmount(key, e.target.value, tx.availableAmount)}
                                className="w-24 px-2 py-1 border border-sky-300 rounded-lg font-mono text-xs font-black text-end bg-white"
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* B. Posted Cash Collections */}
                <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                  <div className="px-3.5 py-2 bg-emerald-50/80 border-b border-emerald-100 flex items-center justify-between text-[11px] font-extrabold text-emerald-900">
                    <span className="flex items-center gap-1.5">
                      <Banknote className="w-3.5 h-3.5 text-emerald-600" />
                      {isAr ? 'سندات تحصيل نقدي معتمدة (الخزينة)' : 'Posted Cash Safe Collections'}
                    </span>
                    <span className="font-mono">{postedCashCollections.length}</span>
                  </div>
                  {postedCashCollections.length === 0 ? (
                    <div className="p-3 text-[11px] text-slate-400 text-center">
                      {isAr ? 'لا توجد سندات تحصيل نقدي غير مخصصة' : 'No unallocated cash collections'}
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-44 overflow-y-auto">
                      {postedCashCollections.map((v) => {
                        const key = `cash_tx::${v.id}`;
                        const isChecked = selectedSources[key] !== undefined;
                        return (
                          <div key={v.id} className={`p-2.5 flex items-center justify-between gap-2 text-xs ${isChecked ? 'bg-emerald-50/50' : ''}`}>
                            <button
                              type="button"
                              onClick={() => toggleSource(key, v.availableAmount)}
                              className="flex items-start gap-2 text-start flex-1 min-w-0 cursor-pointer"
                            >
                              {isChecked ? (
                                <CheckSquare className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                              ) : (
                                <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                              )}
                              <div className="min-w-0">
                                <div className="font-mono font-bold text-slate-900 truncate">{v.id}</div>
                                <div className="text-[10px] text-slate-500 truncate">
                                  {v.safeNameAr || v.safeId} • {String(v.date || v.createdAt || '').slice(0, 10)}
                                </div>
                                <div className="text-[10px] font-mono text-emerald-700 font-bold">
                                  {isAr ? 'متاح:' : 'Avail:'} {v.availableAmount.toLocaleString()} / {v.grossAmount.toLocaleString()}
                                </div>
                              </div>
                            </button>
                            {isChecked && (
                              <input
                                type="number"
                                placeholder="0"
                                step="0.01"
                                min="0"
                                max={v.availableAmount}
                                value={selectedSources[key]}
                                onChange={(e) => updateSourceAmount(key, e.target.value, v.availableAmount)}
                                className="w-24 px-2 py-1 border border-emerald-300 rounded-lg font-mono text-xs font-black text-end bg-white"
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* C. Open Customer Advances (2020205) */}
                {openAdvances.length > 0 && (
                  <div className="bg-white border border-indigo-200 rounded-2xl overflow-hidden">
                    <div className="px-3.5 py-2 bg-indigo-50/80 border-b border-indigo-100 flex items-center justify-between text-[11px] font-extrabold text-indigo-900">
                      <span>{isAr ? 'دفعات مقدمة مفتوحة (2020205)' : 'Open Customer Advances (2020205)'}</span>
                      <span className="font-mono">{openAdvances.length}</span>
                    </div>
                    <div className="divide-y divide-slate-100 max-h-36 overflow-y-auto">
                      {openAdvances.map((adv) => {
                        const key = `advance::${adv.id}`;
                        const avail = round2(Number(adv.remainingAmount) || 0);
                        const isChecked = selectedSources[key] !== undefined;
                        return (
                          <div key={adv.id} className={`p-2.5 flex items-center justify-between gap-2 text-xs ${isChecked ? 'bg-indigo-50/50' : ''}`}>
                            <button
                              type="button"
                              onClick={() => toggleSource(key, avail)}
                              className="flex items-start gap-2 text-start flex-1 min-w-0 cursor-pointer"
                            >
                              {isChecked ? (
                                <CheckSquare className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                              ) : (
                                <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                              )}
                              <div className="min-w-0">
                                <div className="font-mono font-bold text-slate-900 truncate">{adv.id}</div>
                                <div className="text-[10px] font-mono text-indigo-700 font-bold">
                                  {isAr ? 'متبقي:' : 'Remaining:'} {avail.toLocaleString()} EGP
                                </div>
                              </div>
                            </button>
                            {isChecked && (
                              <input
                                type="number"
                                placeholder="0"
                                step="0.01"
                                min="0"
                                max={avail}
                                value={selectedSources[key]}
                                onChange={(e) => updateSourceAmount(key, e.target.value, avail)}
                                className="w-24 px-2 py-1 border border-indigo-300 rounded-lg font-mono text-xs font-black text-end bg-white"
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* D. Open Contract Deductions (3020108) */}
                {clientDeductions.length > 0 && (
                  <div className="bg-white border border-violet-200 rounded-2xl overflow-hidden">
                    <div className="px-3.5 py-2 bg-violet-50/80 border-b border-violet-100 flex items-center justify-between text-[11px] font-extrabold text-violet-900">
                      <span className="flex items-center gap-1.5">
                        <Percent className="w-3.5 h-3.5 text-violet-600" />
                        {isAr ? 'خصومات وحوافز عقود العملاء (3020108)' : 'Contract Rebates / Deductions (3020108)'}
                      </span>
                      <span className="font-mono">{clientDeductions.length}</span>
                    </div>
                    <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto">
                      {clientDeductions.map((ded) => {
                        const dedId = ded.id || ded.voucherCode;
                        const avail = round2(Number(ded.remainingAmount) || 0);
                        const isChecked = selectedDeductions[dedId] !== undefined;
                        return (
                          <div key={dedId} className={`p-2.5 flex items-center justify-between gap-2 text-xs ${isChecked ? 'bg-violet-50/50' : ''}`}>
                            <button
                              type="button"
                              onClick={() => toggleDeduction(dedId, avail)}
                              className="flex items-start gap-2 text-start flex-1 min-w-0 cursor-pointer"
                            >
                              {isChecked ? (
                                <CheckSquare className="w-4 h-4 text-violet-600 shrink-0 mt-0.5" />
                              ) : (
                                <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                              )}
                              <div className="min-w-0">
                                <div className="font-mono font-bold text-slate-900 truncate">{ded.voucherCode}</div>
                                <div className="text-[10px] text-slate-500 truncate">
                                  {ded.clauseTitleAr || ded.deductionType || (isAr ? 'خصم تعاقدي' : 'Contract Rebate')}
                                </div>
                                <div className="text-[10px] font-mono text-violet-700 font-bold">
                                  {isAr ? 'متاح:' : 'Open:'} {avail.toLocaleString()} EGP
                                </div>
                              </div>
                            </button>
                            {isChecked && (
                              <input
                                type="number"
                                placeholder="0"
                                step="0.01"
                                min="0"
                                max={avail}
                                value={selectedDeductions[dedId]}
                                onChange={(e) => updateDeductionAmount(dedId, e.target.value, avail)}
                                className="w-24 px-2 py-1 border border-violet-300 rounded-lg font-mono text-xs font-black text-end bg-white"
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* E. Awaiting Clearing Cheques / Pending Cash Vouchers (Read-Only Warning) */}
                {(awaitingClearingBankReceipts.length > 0 || pendingApprovalCashCollections.length > 0) && (
                  <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-3 space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-extrabold text-amber-900">
                      <span className="flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-amber-600" />
                        {isAr ? 'تحصيلات قيد الانتظار (بنوك أو خزينة — غير قابلة للتسوية بعد)' : 'Awaiting Clearing / Cash Approval'}
                      </span>
                      <span className="font-mono">{awaitingClearingBankReceipts.length + pendingApprovalCashCollections.length}</span>
                    </div>
                    <div className="space-y-1.5 max-h-28 overflow-y-auto">
                      {pendingApprovalCashCollections.map((v) => (
                        <div key={v.id} className="flex items-center justify-between text-[11px] bg-white/80 px-2.5 py-1.5 rounded-lg border border-amber-200/80">
                          <div>
                            <span className="font-mono font-bold text-slate-800">{v.id}</span>
                            <span className="ms-2 px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                              {isAr ? 'بانتظار اعتماد الخزينة' : 'pending_approval'}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-slate-900">{Number(v.amountInEGP ?? v.amount ?? 0).toLocaleString()}</span>
                            <button
                              type="button"
                              onClick={() => {
                                window.dispatchEvent(new CustomEvent('navigate_to_tab', { detail: { module: 'finance', tab: 'cash_safes' } }));
                                onClose();
                              }}
                              className="px-2 py-0.5 rounded bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold cursor-pointer"
                            >
                              {isAr ? 'الخزائن' : 'Safes'}
                            </button>
                          </div>
                        </div>
                      ))}
                      {awaitingClearingBankReceipts.map((t) => (
                        <div key={t.id} className="flex items-center justify-between text-[11px] bg-white/80 px-2.5 py-1.5 rounded-lg border border-amber-200/80">
                          <div>
                            <span className="font-mono font-bold text-slate-800">{t.id}</span>
                            {t.chequeSerial && <span className="text-slate-500 ms-1.5">#{t.chequeSerial}</span>}
                            <span className="ms-2 px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                              {t.status}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-slate-900">{Number(t.debit || 0).toLocaleString()}</span>
                            <button
                              type="button"
                              onClick={() => {
                                window.__appFocusBankTxId = t.id;
                                window.dispatchEvent(new CustomEvent('app_focus_bank_tx', { detail: { txId: t.id } }));
                                window.dispatchEvent(new CustomEvent('navigate_to_tab', { detail: { module: 'finance', tab: 'banks' } }));
                                onClose();
                              }}
                              className="text-indigo-700 hover:underline flex items-center gap-0.5 font-bold cursor-pointer"
                              title={isAr ? 'فتح لتأكيد التحصيل في البنوك' : 'Confirm clearing in Banks'}
                            >
                              <ExternalLink className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              )}

              {/* RIGHT PANE: TARGET OPEN SALES INVOICES */}
              <div className={`${activeTab === 'prepare' ? 'lg:col-span-8' : 'lg:col-span-7'} space-y-3`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-black text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                    <Receipt className="w-4 h-4 text-indigo-600" />
                    <span>{isAr ? '٢. فواتير العميل المفتوحة (تخصيص 1 إلى متعدد)' : '2. Target Open Sales Invoices'}</span>
                  </h4>
                  <div className="flex items-center gap-2">
                    {activeTab === 'settle' && (
                      <button
                        type="button"
                        onClick={handleAutoDistributeFifo}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-extrabold transition cursor-pointer shadow-xs"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>{isAr ? 'توزيع تلقائي (أقدم استحقاقاً أولاً FIFO)' : 'Auto-Distribute FIFO'}</span>
                      </button>
                    )}
                    {Object.keys(selectedTargets).length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedTargets({})}
                        className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                      >
                        {isAr ? 'مسح الاختيار' : 'Clear'}
                      </button>
                    )}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                  {clientInvoices.length === 0 ? (
                    <div className="p-10 text-center text-xs text-slate-400 font-bold">
                      {isAr ? 'لا توجد فواتير مبيعات مفتوحة لهذا العميل.' : 'No open sales invoices for this client.'}
                    </div>
                  ) : (
                    <div className="overflow-x-auto max-h-[430px] overflow-y-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0 z-10">
                          <tr>
                            <th className="py-2.5 px-3 text-start font-extrabold">{isAr ? 'الفاتورة / أمر البيع' : 'Invoice / SO'}</th>
                            <th className="py-2.5 px-2 text-center font-extrabold">{isAr ? 'الاستحقاق' : 'Due Date'}</th>
                            <th className="py-2.5 px-2 text-end font-extrabold">{isAr ? 'المتبقي المفتوح' : 'Remaining'}</th>
                            <th className="py-2.5 px-3 text-end font-extrabold w-36">{isAr ? 'المبلغ المخصص' : 'Allocate (EGP)'}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {clientInvoices.map((inv) => {
                            const isChecked = selectedTargets[inv.id] !== undefined;
                            return (
                              <tr key={inv.id} className={isChecked ? 'bg-indigo-50/50' : 'hover:bg-slate-50'}>
                                <td className="py-2.5 px-3">
                                  <button
                                    type="button"
                                    onClick={() => toggleTargetInvoice(inv)}
                                    className="flex items-start gap-2 text-start cursor-pointer"
                                  >
                                    {isChecked ? (
                                      <CheckSquare className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                                    ) : (
                                      <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                                    )}
                                    <div>
                                      <div className="font-mono font-black text-slate-900">#{inv.formattedSerial}</div>
                                      <div className="text-[10px] font-mono text-slate-500">
                                        {inv.invoiceDate} {inv.orderNo ? `• SO-${inv.orderNo}` : ''}
                                      </div>
                                    </div>
                                  </button>
                                </td>
                                <td className="py-2.5 px-2 text-center font-mono">
                                  <div className="text-[11px] font-bold text-slate-700">{inv.dueDate || '—'}</div>
                                  {inv.daysDelta !== null && inv.daysDelta < 0 && (
                                    <span className="inline-block px-1.5 py-0.2 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-black">
                                      {isAr ? `متأخر ${Math.abs(inv.daysDelta)} ي` : `${Math.abs(inv.daysDelta)}d overdue`}
                                    </span>
                                  )}
                                </td>
                                <td className="py-2.5 px-2 text-end font-mono font-bold text-slate-800">
                                  {inv.remainingAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                                </td>
                                <td className="py-2.5 px-3 text-end">
                                  {isChecked ? (
                                    <input
                                      type="number"
                                      placeholder="0"
                                      step="0.01"
                                      min="0"
                                      max={inv.remainingAmount}
                                      value={selectedTargets[inv.id]}
                                      onChange={(e) => updateTargetAmount(inv, e.target.value)}
                                      className="w-28 px-2 py-1 border border-indigo-300 rounded-lg font-mono text-xs font-black text-end bg-white"
                                    />
                                  ) : (
                                    <span className="text-slate-300 font-mono">—</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* HISTORY & REVERSAL TAB */
          <div className="flex-1 overflow-y-auto p-5 space-y-3">
            {historyList.length === 0 ? (
              <div className="py-16 text-center text-xs text-slate-400 font-bold">
                {isAr ? 'لا توجد تسويات متعددة الأطراف مسجلة لهذا العميل حتى الآن.' : 'No Many-to-Many settlements recorded for this client yet.'}
              </div>
            ) : (
              historyList.map((stl) => {
                const isActive = stl.status === 'active';
                return (
                  <div
                    key={stl.id}
                    className={`p-4 rounded-2xl border space-y-2.5 ${
                      isActive ? 'bg-white border-slate-200 shadow-2xs' : 'bg-rose-50/40 border-rose-200 opacity-80'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-black text-sm text-slate-900">{stl.id}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${
                            isActive
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-rose-100 text-rose-700 border-rose-200'
                          }`}
                        >
                          {isActive ? (isAr ? 'تسوية سارية' : 'Active') : (isAr ? 'معكوسة' : 'Reversed')}
                        </span>
                        <span className="text-xs font-mono text-slate-500">{stl.settlementDate}</span>
                        {stl.jeId && (
                          <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 font-mono text-[10px] font-bold">
                            {stl.jeId}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono font-black text-sm text-emerald-700">
                          {Number(stl.totalSettled || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })} EGP
                        </span>
                        {isActive && confirmReverseId !== stl.id && (
                          <button
                            type="button"
                            onClick={() => setConfirmReverseId(stl.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>{isAr ? 'عكس التسوية' : 'Reverse'}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                      <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                        <div className="font-bold text-slate-600 mb-1">{isAr ? 'المصادر المستخدمة:' : 'Sources Used:'}</div>
                        <div className="flex flex-wrap gap-1">
                          {(stl.sources || []).map((s, idx) => (
                            <span key={idx} className="px-2 py-0.5 rounded bg-white border border-slate-200 font-mono text-[10px]">
                              {s.label || s.sourceId}: {Number(s.amount || 0).toLocaleString()}
                            </span>
                          ))}
                          {(stl.deductions || []).map((d, idx) => (
                            <span key={`d-${idx}`} className="px-2 py-0.5 rounded bg-violet-50 border border-violet-200 text-violet-800 font-mono text-[10px]">
                              {d.voucherCode}: {Number(d.amount || 0).toLocaleString()}
                            </span>
                          ))}
                        </div>
                      </div>
                      <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                        <div className="font-bold text-slate-600 mb-1">{isAr ? 'الفواتير المغلقة:' : 'Target Invoices:'}</div>
                        <div className="flex flex-wrap gap-1">
                          {(stl.targets || []).map((t, idx) => (
                            <span key={idx} className="px-2 py-0.5 rounded bg-white border border-slate-200 font-mono text-[10px]">
                              #{t.serialNo || t.docId}: {Number(t.amount || 0).toLocaleString()}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    {stl.notes && <div className="text-[11px] text-slate-600">{stl.notes}</div>}
                    {stl.status === 'reversed' && stl.reversalReason && (
                      <div className="text-[11px] font-bold text-rose-700">
                        {isAr ? 'سبب العكس:' : 'Reversal Reason:'} {stl.reversalReason} ({stl.reversedByName})
                      </div>
                    )}

                    {confirmReverseId === stl.id && (
                      <div className="pt-2 border-t border-rose-200 flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={reverseReasonMap[stl.id] || ''}
                          onChange={(e) => setReverseReasonMap((p) => ({ ...p, [stl.id]: e.target.value }))}
                          placeholder={isAr ? 'اكتب سبب عكس التسوية...' : 'Enter reversal reason...'}
                          className="flex-1 min-w-[200px] px-3 py-1.5 border border-rose-300 rounded-xl text-xs bg-white"
                        />
                        <button
                          type="button"
                          disabled={reversingId === stl.id}
                          onClick={() => handleReverseSettlement(stl.id)}
                          className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold disabled:opacity-50 cursor-pointer flex items-center gap-1"
                        >
                          {reversingId === stl.id && <PeacockLoader size="xxs" inline variant="white" />}
                          <span>{isAr ? 'تأكيد العكس وإعادة الأرصدة' : 'Confirm Reversal'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmReverseId('')}
                          className="px-3 py-1.5 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                        >
                          {isAr ? 'إلغاء' : 'Cancel'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Footer Live Match Summary */}
        {(activeTab === 'settle' || activeTab === 'prepare') && (
          <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="flex flex-wrap items-center gap-4 text-xs">
              {activeTab === 'settle' && (
                <div>
                  <span className="text-slate-500 font-bold">{isAr ? 'إجمالي المصادر والخصومات:' : 'Sources + Deductions:'}</span>{' '}
                  <span className="font-mono font-black text-emerald-700">{totals.availableTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })} EGP</span>
                </div>
              )}
              <div>
                <span className="text-slate-500 font-bold">{isAr ? 'المخصص للفواتير:' : 'Allocated to Invoices:'}</span>{' '}
                <span className="font-mono font-black text-indigo-700">{totals.targetTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })} EGP</span>
              </div>
              {activeTab === 'settle' && (
                <div
                  className={`px-2.5 py-1 rounded-full font-mono font-black text-[11px] border flex items-center gap-1 ${
                    totals.isMatched
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                      : 'bg-amber-50 text-amber-800 border-amber-300'
                  }`}
                >
                  {totals.isMatched ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                  <span>
                    {isAr ? 'الفرق:' : 'Diff:'} {totals.diff.toLocaleString('en-US', { minimumFractionDigits: 2 })} EGP
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                {isAr ? 'إغلاق' : 'Close'}
              </button>
              {activeTab === 'prepare' ? (
                <button
                  type="button"
                  disabled={isSubmitting || totals.targetTotal <= 0}
                  onClick={handleSubmitPreparedCollection}
                  className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black disabled:opacity-45 transition cursor-pointer flex items-center gap-1.5 shadow-sm"
                >
                  {isSubmitting ? <PeacockLoader size="xxs" inline variant="white" /> : <Sparkles className="w-4 h-4" />}
                  <span>
                    {prepareMode === 'direct_bank_draft'
                      ? (isAr ? 'حفظ وإدراج مسودة بالبنك (Draft)' : 'Save & Place Bank Draft')
                      : (isAr ? 'إصدار إذن التحصيل للخزينة والبنك' : 'Issue Prepared Collection Voucher')}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isSubmitting || !totals.isMatched}
                  onClick={handleSubmitSettlement}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black disabled:opacity-45 transition cursor-pointer flex items-center gap-1.5 shadow-sm"
                >
                  {isSubmitting ? <PeacockLoader size="xxs" inline variant="white" /> : <Handshake className="w-4 h-4" />}
                  <span>{isAr ? 'اعتماد وتنفيذ التسوية المتعددة' : 'Post Many-to-Many Settlement'}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

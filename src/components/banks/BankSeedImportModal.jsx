import React, { useState, useMemo } from 'react';
import {
  Download,
  X,
  Landmark,
  SlidersHorizontal,
  BookOpen,
  Building2,
  CheckSquare,
  Square,
  ChevronDown,
} from 'lucide-react';
import {
  BANK_ACCOUNT_NATURES,
  BANK_TRANX_TYPES,
  createEmptyRuleSpec,
} from '../../utils/bankEngine';
import {
  SEED_BANK_ACCOUNTS,
  SEED_COUNTERPARTY_BANKS,
  SEED_CHEQUE_BOOK_RANGES,
  SEED_BANK_RULES,
  seedBanksCatalogFromSheet,
} from '../../utils/bankSeedCatalog';
import { RuleSpecFields } from './BankFeeRuleEditorRow';

function cloneDeep(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export default function BankSeedImportModal({
  isOpen,
  onClose,
  existingBanks = [],
  existingConfig = {},
  currentUser = {},
  onSeedComplete = () => {},
  onError = () => {},
  isAr = true,
}) {
  const existingByAccNum = useMemo(() => {
    const map = new Map();
    existingBanks.forEach((b) => {
      if (b.accountNumber) map.set(String(b.accountNumber).trim(), b);
    });
    return map;
  }, [existingBanks]);

  const existingById = useMemo(() => {
    return new Map(existingBanks.map((b) => [b.id, b]));
  }, [existingBanks]);

  const [activeTab, setActiveTab] = useState('accounts'); // 'accounts' | 'rules' | 'cheque_books' | 'counterparties'
  const [isSubmitting, setIsSubmitting] = useState(false);

  // 1. Accounts customizable draft
  const [accountRows, setAccountRows] = useState(() =>
    SEED_BANK_ACCOUNTS.map((acc) => {
      const matched =
        existingBanks.find((b) => String(b.accountNumber || '').trim() === acc.accountNumber) ||
        existingBanks.find((b) => b.id === acc.id);
      return {
        ...acc,
        include: true,
        existingAction: matched ? 'skip' : 'create', // 'skip' | 'overwrite' | 'create'
      };
    })
  );

  // 2. Bank Rules customizable draft
  const [ruleDrafts, setRuleDrafts] = useState(() => cloneDeep(SEED_BANK_RULES));
  const [ruleActionByBank, setRuleActionByBank] = useState(() => {
    const init = {};
    Object.keys(SEED_BANK_RULES).forEach((code) => {
      const hasExisting = Boolean(existingConfig?.bankRules?.[code]);
      init[code] = hasExisting ? 'fill_missing' : 'overwrite';
    });
    return init;
  });
  const [expandedRuleBank, setExpandedRuleBank] = useState('QNB');

  // 3. Cheque Books customizable draft
  const [bookRows, setBookRows] = useState(() =>
    SEED_CHEQUE_BOOK_RANGES.map((b) => ({ ...b, include: true }))
  );
  const [chequeBookDuplicateAction, setChequeBookDuplicateAction] = useState('skip');

  // 4. Counterparty Banks customizable draft
  const [cpRows, setCpRows] = useState(() =>
    SEED_COUNTERPARTY_BANKS.map((c) => ({ ...c, include: true }))
  );
  const [counterpartyDuplicateAction, setCounterpartyDuplicateAction] = useState('skip');

  if (!isOpen) return null;

  const findMatchedAccount = (seedAcc) =>
    existingByAccNum.get(String(seedAcc.accountNumber || '').trim()) || existingById.get(seedAcc.id);

  const selectedAccountsCount = accountRows.filter((r) => r.include).length;
  const selectedRulesCount = Object.values(ruleActionByBank).filter((a) => a !== 'skip').length;
  const selectedBooksCount = bookRows.filter((b) => b.include).length;
  const selectedCpCount = cpRows.filter((c) => c.include).length;

  const patchAccountRow = (seedId, patch) => {
    setAccountRows((prev) => prev.map((r) => (r.id === seedId ? { ...r, ...patch } : r)));
  };

  const applyBatchAccountSelection = (mode) => {
    setAccountRows((prev) =>
      prev.map((r) => {
        const matched = findMatchedAccount(r);
        if (mode === 'all') return { ...r, include: true };
        if (mode === 'none') return { ...r, include: false };
        if (mode === 'only_new') return { ...r, include: !matched };
        if (mode === 'overwrite_matched') {
          return matched ? { ...r, include: true, existingAction: 'overwrite' } : r;
        }
        if (mode === 'skip_matched') {
          return matched ? { ...r, existingAction: 'skip' } : r;
        }
        return r;
      })
    );
  };

  const handleConfirmImport = async () => {
    setIsSubmitting(true);
    try {
      const result = await seedBanksCatalogFromSheet({
        existingBanks,
        existingConfig,
        accountsToImport: accountRows.filter((r) => r.include),
        bankRulesToImport: ruleDrafts,
        ruleActionByBank,
        chequeBooksToImport: bookRows.filter((b) => b.include),
        chequeBookDuplicateAction,
        counterpartyBanksToImport: cpRows.filter((c) => c.include),
        counterpartyDuplicateAction,
        currentUser,
      });
      onSeedComplete(result);
      onClose();
    } catch (err) {
      onError(err?.message || 'Failed to execute customized import');
    } finally {
      setIsSubmitting(false);
    }
  };

  const MODAL_TABS = [
    { id: 'accounts', labelAr: `الحسابات (${selectedAccountsCount}/${accountRows.length})`, labelEn: `Accounts (${selectedAccountsCount}/${accountRows.length})`, icon: Landmark },
    { id: 'rules', labelAr: `قواعد البنوك (${selectedRulesCount}/${Object.keys(ruleDrafts).length})`, labelEn: `Bank Rules (${selectedRulesCount}/${Object.keys(ruleDrafts).length})`, icon: SlidersHorizontal },
    { id: 'cheque_books', labelAr: `دفاتر الشيكات (${selectedBooksCount}/${bookRows.length})`, labelEn: `Cheque Books (${selectedBooksCount}/${bookRows.length})`, icon: BookOpen },
    { id: 'counterparties', labelAr: `البنوك الأخرى (${selectedCpCount}/${cpRows.length})`, labelEn: `Counterparties (${selectedCpCount}/${cpRows.length})`, icon: Building2 },
  ];

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-950/65 backdrop-blur-xs">
      <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden text-start">
        {/* Header */}
        <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div>
            <h3 className="text-sm sm:text-base font-black text-slate-900">
              {isAr ? 'معالج الاستيراد والتخصيص من شيت BANKS 25-26' : 'Customizable Seed Import (BANKS 25-26)'}
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {isAr
                ? 'حدد العناصر المراد إضافتها، واختر ما يتم الاحتفاظ به أو تحديثه، وعدّل القيم قبل الحفظ.'
                : 'Select exactly what to import, decide whether to keep or overwrite matched items, and customize values before saving.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center gap-1.5 shrink-0">
          {MODAL_TABS.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? 'text-emerald-400' : 'text-slate-500'}`} />
                <span>{isAr ? t.labelAr : t.labelEn}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* TAB 1: ACCOUNTS */}
          {activeTab === 'accounts' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 p-2.5 rounded-2xl border border-slate-200 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => applyBatchAccountSelection('all')}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 font-bold text-slate-700 cursor-pointer"
                  >
                    {isAr ? 'تحديد الكل' : 'Select All'}
                  </button>
                  <button
                    type="button"
                    onClick={() => applyBatchAccountSelection('only_new')}
                    className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 font-bold text-emerald-800 cursor-pointer"
                  >
                    {isAr ? 'الجديد فقط' : 'Only New'}
                  </button>
                  <button
                    type="button"
                    onClick={() => applyBatchAccountSelection('none')}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 font-bold text-slate-500 cursor-pointer"
                  >
                    {isAr ? 'إلغاء الكل' : 'Clear'}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-bold text-slate-500">{isAr ? 'الحسابات المطابقة:' : 'Matched Accounts:'}</span>
                  <button
                    type="button"
                    onClick={() => applyBatchAccountSelection('skip_matched')}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 font-bold text-slate-700 cursor-pointer"
                  >
                    {isAr ? 'إبقاء الموجود كما هو' : 'Keep All Existing'}
                  </button>
                  <button
                    type="button"
                    onClick={() => applyBatchAccountSelection('overwrite_matched')}
                    className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 hover:bg-amber-100 font-bold text-amber-800 cursor-pointer"
                  >
                    {isAr ? 'تحديث الموجود بالقيم أدناه' : 'Update All Existing'}
                  </button>
                </div>
              </div>

              <div className="border border-slate-200 rounded-2xl overflow-x-auto">
                <table className="w-full text-start border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                      <th className="p-2.5 text-center w-9">{isAr ? 'ضَم' : 'Add'}</th>
                      <th className="p-2.5 text-start">{isAr ? 'الحالة' : 'Match'}</th>
                      <th className="p-2.5 text-start">{isAr ? 'البنك (كود)' : 'Group'}</th>
                      <th className="p-2.5 text-start">{isAr ? 'الاسم المختصر للحساب' : 'Account Label'}</th>
                      <th className="p-2.5 text-start">{isAr ? 'الطبيعة' : 'Nature'}</th>
                      <th className="p-2.5 text-center">CPS</th>
                      <th className="p-2.5 text-start">{isAr ? 'الرصيد الافتتاحي' : 'Opening Bal'}</th>
                      <th className="p-2.5 text-start">{isAr ? 'تاريخ الافتتاح' : 'As-Of'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {accountRows.map((row) => {
                      const matched = findMatchedAccount(row);
                      const isSkipped = Boolean(matched && row.existingAction === 'skip');
                      return (
                        <tr key={row.id} className={!row.include ? 'opacity-45 bg-slate-50/50' : 'hover:bg-slate-50/60'}>
                          <td className="p-2 text-center">
                            <button
                              type="button"
                              onClick={() => patchAccountRow(row.id, { include: !row.include })}
                              className="text-blue-600 cursor-pointer"
                            >
                              {row.include ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4 text-slate-400" />}
                            </button>
                          </td>
                          <td className="p-2 whitespace-nowrap">
                            {matched ? (
                              <select
                                disabled={!row.include}
                                value={row.existingAction}
                                onChange={(e) => patchAccountRow(row.id, { existingAction: e.target.value })}
                                className={`px-1.5 py-1 rounded-lg border text-[10px] font-bold ${
                                  row.existingAction === 'overwrite'
                                    ? 'bg-amber-50 border-amber-300 text-amber-900'
                                    : 'bg-slate-100 border-slate-200 text-slate-600'
                                }`}
                              >
                                <option value="skip">{isAr ? `إبقاء (${matched.id})` : `Keep (${matched.id})`}</option>
                                <option value="overwrite">{isAr ? `تحديث (${matched.id})` : `Update (${matched.id})`}</option>
                              </select>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                                {isAr ? 'جديد' : 'New'}
                              </span>
                            )}
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              maxLength={20}
                              disabled={!row.include || isSkipped}
                              value={row.bankGroup}
                              onChange={(e) => patchAccountRow(row.id, { bankGroup: e.target.value.toUpperCase() })}
                              className="w-20 px-2 py-1 bg-white border border-slate-200 rounded-lg font-mono font-bold text-[11px] uppercase disabled:bg-slate-50"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              disabled={!row.include || isSkipped}
                              value={row.accountLabel}
                              onChange={(e) => patchAccountRow(row.id, { accountLabel: e.target.value })}
                              className="w-44 px-2 py-1 bg-white border border-slate-200 rounded-lg font-bold text-[11px] disabled:bg-slate-50"
                            />
                            <div className="font-mono text-[10px] text-slate-400 mt-0.5">{row.accountNumber}</div>
                          </td>
                          <td className="p-2">
                            <select
                              disabled={!row.include || isSkipped}
                              value={row.accountType}
                              onChange={(e) =>
                                patchAccountRow(row.id, {
                                  accountType: e.target.value,
                                  isCps: e.target.value === 'current' ? row.isCps : false,
                                })
                              }
                              className="px-2 py-1 bg-white border border-slate-200 rounded-lg text-[11px] font-bold disabled:bg-slate-50"
                            >
                              {BANK_ACCOUNT_NATURES.map((nat) => (
                                <option key={nat.id} value={nat.id}>
                                  {isAr ? nat.labelAr : nat.labelEn}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="p-2 text-center">
                            <input
                              type="checkbox"
                              disabled={!row.include || isSkipped || row.accountType !== 'current'}
                              checked={Boolean(row.isCps)}
                              onChange={(e) => patchAccountRow(row.id, { isCps: e.target.checked })}
                              className="h-3.5 w-3.5 rounded text-indigo-600 disabled:opacity-30"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="number"
                              placeholder="0"
                              step="0.01"
                              disabled={!row.include || isSkipped}
                              value={row.openingBalance}
                              onChange={(e) => patchAccountRow(row.id, { openingBalance: e.target.value })}
                              className="w-28 px-2 py-1 bg-white border border-slate-200 rounded-lg font-mono font-bold text-[11px] disabled:bg-slate-50"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="date"
                              disabled={!row.include || isSkipped}
                              value={row.openingBalanceDate || '2025-01-01'}
                              onChange={(e) => patchAccountRow(row.id, { openingBalanceDate: e.target.value })}
                              className="px-2 py-1 bg-white border border-slate-200 rounded-lg font-mono text-[10px] disabled:bg-slate-50"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 2: BANK FEE & CLEARING RULES */}
          {activeTab === 'rules' && (
            <div className="space-y-3">
              {Object.entries(ruleDrafts).map(([bankCode, ruleSet]) => {
                const action = ruleActionByBank[bankCode] || 'fill_missing';
                const hasExisting = Boolean(existingConfig?.bankRules?.[bankCode]);
                const isExpanded = expandedRuleBank === bankCode;
                return (
                  <div key={bankCode} className="border border-slate-200 rounded-2xl overflow-hidden bg-white">
                    <div className="px-4 py-3 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-black text-xs px-2 py-0.5 rounded-lg bg-blue-100 text-blue-900">
                          {bankCode}
                        </span>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          hasExisting
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-slate-100 text-slate-500 border-slate-200'
                        }`}>
                          {hasExisting ? (isAr ? 'لديه قواعد حالية' : 'Has Existing Rules') : (isAr ? 'بدون قواعد حالية' : 'No Existing Rules')}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <select
                          value={action}
                          onChange={(e) =>
                            setRuleActionByBank((prev) => ({ ...prev, [bankCode]: e.target.value }))
                          }
                          className="px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-[11px] font-bold text-slate-800"
                        >
                          <option value="fill_missing">{isAr ? 'إكمال الناقص فقط (إبقاء الموجود)' : 'Fill Missing Only (Keep Existing)'}</option>
                          <option value="overwrite">{isAr ? 'استبدال قواعد البنك بهذه القيم' : 'Overwrite With Seed Values'}</option>
                          <option value="skip">{isAr ? 'تخطي (عدم استيراد)' : 'Skip Bank'}</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => setExpandedRuleBank(isExpanded ? null : bankCode)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-slate-700 cursor-pointer"
                        >
                          <span>{isAr ? 'تخصيص القيم' : 'Edit Presets'}</span>
                          <ChevronDown className={`h-3 w-3 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                        </button>
                      </div>
                    </div>

                    {isExpanded && action !== 'skip' && (
                      <div className="p-3 space-y-2.5 border-t border-slate-100">
                        {BANK_TRANX_TYPES.filter((t) => ruleSet[t.id]).map((tranx) => (
                          <div key={tranx.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/70 space-y-2">
                            <span className="text-[11px] font-extrabold text-slate-800 block">
                              {isAr ? tranx.labelAr : tranx.labelEn} — {isAr ? 'بنك آخر مختلف' : 'Different Counterparty Bank'}
                            </span>
                            <RuleSpecFields
                              compact
                              rule={createEmptyRuleSpec(ruleSet[tranx.id]?.otherBank)}
                              isAr={isAr}
                              onChange={(nextOther) =>
                                setRuleDrafts((prev) => ({
                                  ...prev,
                                  [bankCode]: {
                                    ...prev[bankCode],
                                    [tranx.id]: {
                                      ...prev[bankCode][tranx.id],
                                      otherBank: nextOther,
                                    },
                                  },
                                }))
                              }
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* TAB 3: CHEQUE BOOKS */}
          {activeTab === 'cheque_books' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between bg-slate-50 p-2.5 rounded-2xl border border-slate-200 text-xs">
                <span className="font-bold text-slate-700">
                  {isAr ? 'دفاتر الشيكات المستخرجة من Bank Serials' : 'Cheque Book Serial Ranges from Bank Serials'}
                </span>
                <select
                  value={chequeBookDuplicateAction}
                  onChange={(e) => setChequeBookDuplicateAction(e.target.value)}
                  className="px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-[11px] font-bold"
                >
                  <option value="skip">{isAr ? 'تخطي الدفاتر الموجودة مسبقاً' : 'Keep Existing Matching Books'}</option>
                  <option value="overwrite">{isAr ? 'تحديث الدفاتر الموجودة' : 'Overwrite Matching Books'}</option>
                </select>
              </div>

              <div className="border border-slate-200 rounded-2xl overflow-x-auto">
                <table className="w-full text-start border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                      <th className="p-2.5 text-center w-9">{isAr ? 'ضَم' : 'Add'}</th>
                      <th className="p-2.5 text-start">{isAr ? 'الحساب' : 'Account'}</th>
                      <th className="p-2.5 text-start">{isAr ? 'من مسلسل' : 'From Serial'}</th>
                      <th className="p-2.5 text-start">{isAr ? 'إلى مسلسل' : 'To Serial'}</th>
                      <th className="p-2.5 text-start">{isAr ? 'عدد الأوراق' : 'Leaves'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {bookRows.map((b) => {
                      const leaves = Math.max(0, Number(b.toSerial) - Number(b.fromSerial) + 1);
                      return (
                        <tr key={b.id} className={!b.include ? 'opacity-45' : ''}>
                          <td className="p-2.5 text-center">
                            <input
                              type="checkbox"
                              checked={b.include}
                              onChange={(e) =>
                                setBookRows((prev) =>
                                  prev.map((x) => (x.id === b.id ? { ...x, include: e.target.checked } : x))
                                )
                              }
                            />
                          </td>
                          <td className="p-2.5 font-bold text-slate-800">{b.accountLabel} ({b.bankGroup})</td>
                          <td className="p-2.5">
                            <input
                              type="number"
                              placeholder="0"
                              disabled={!b.include}
                              value={b.fromSerial}
                              onChange={(e) =>
                                setBookRows((prev) =>
                                  prev.map((x) => (x.id === b.id ? { ...x, fromSerial: Number(e.target.value) } : x))
                                )
                              }
                              className="w-32 px-2 py-1 bg-white border border-slate-200 rounded-lg font-mono font-bold"
                            />
                          </td>
                          <td className="p-2.5">
                            <input
                              type="number"
                              placeholder="0"
                              disabled={!b.include}
                              value={b.toSerial}
                              onChange={(e) =>
                                setBookRows((prev) =>
                                  prev.map((x) => (x.id === b.id ? { ...x, toSerial: Number(e.target.value) } : x))
                                )
                              }
                              className="w-32 px-2 py-1 bg-white border border-slate-200 rounded-lg font-mono font-bold"
                            />
                          </td>
                          <td className="p-2.5 font-mono font-bold text-blue-700">{leaves}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 4: COUNTERPARTY BANKS */}
          {activeTab === 'counterparties' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 p-2.5 rounded-2xl border border-slate-200 text-xs">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCpRows((prev) => prev.map((c) => ({ ...c, include: true })))}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 font-bold text-slate-700 cursor-pointer"
                  >
                    {isAr ? 'تحديد الكل' : 'Select All'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCpRows((prev) => prev.map((c) => ({ ...c, include: false })))}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 font-bold text-slate-500 cursor-pointer"
                  >
                    {isAr ? 'إلغاء الكل' : 'Clear'}
                  </button>
                </div>
                <select
                  value={counterpartyDuplicateAction}
                  onChange={(e) => setCounterpartyDuplicateAction(e.target.value)}
                  className="px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-[11px] font-bold"
                >
                  <option value="skip">{isAr ? 'إبقاء البنوك المسجلة مسبقاً' : 'Keep Existing Banks'}</option>
                  <option value="overwrite">{isAr ? 'تحديث البنوك المسجلة' : 'Overwrite Existing Banks'}</option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {cpRows.map((cp) => (
                  <div
                    key={cp.id}
                    className={`p-2.5 rounded-xl border border-slate-200 flex items-center gap-2 ${
                      !cp.include ? 'opacity-45 bg-slate-50' : 'bg-white'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={cp.include}
                      onChange={(e) =>
                        setCpRows((prev) =>
                          prev.map((x) => (x.id === cp.id ? { ...x, include: e.target.checked } : x))
                        )
                      }
                    />
                    <span className="font-mono text-[10px] font-black px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 shrink-0">
                      {cp.code}
                    </span>
                    <input
                      type="text"
                      disabled={!cp.include}
                      value={isAr ? cp.nameAr : cp.nameEn}
                      onChange={(e) =>
                        setCpRows((prev) =>
                          prev.map((x) =>
                            x.id === cp.id
                              ? isAr
                                ? { ...x, nameAr: e.target.value }
                                : { ...x, nameEn: e.target.value }
                              : x
                          )
                        )
                      }
                      className="flex-1 min-w-0 px-2 py-1 border border-slate-200 rounded-lg text-xs font-bold"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] font-bold text-slate-500">
            {isAr
              ? `المحدد للاستيراد: ${selectedAccountsCount} حساب · ${selectedRulesCount} بنوك قواعد · ${selectedBooksCount} دفاتر · ${selectedCpCount} بنوك أخرى`
              : `Selected: ${selectedAccountsCount} accounts · ${selectedRulesCount} bank rules · ${selectedBooksCount} cheque books · ${selectedCpCount} counterparties`}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-200 cursor-pointer"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleConfirmImport}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-black cursor-pointer"
            >
              <Download className="h-4 w-4" />
              <span>{isSubmitting ? (isAr ? 'جاري التنفيذ...' : 'Importing...') : (isAr ? 'تنفيذ الاستيراد المخصص' : 'Apply & Import Selected')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

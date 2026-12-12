import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import {
  getAccountDisplayName,
  inferBankGroup,
  resolveBankGroupBrand,
} from '../../utils/bankEngine';
import BankGroupAvatar from './BankGroupAvatar';
import BankStatementsWorkspace from './BankStatementsWorkspace';

export default function BankAccountStatementsModal({
  isOpen,
  onClose,
  bankAccount = null,
  banksList = [],
  bankConfig = {},
  bankTransactions = [],
  bankStatements = [],
  accountsList = [],
  clientsList = [],
  suppliersList = [],
  cashSafesList = [],
  costCentersList = [],
  accountingLinks = {},
  permissions = {},
  canEditBankTx = false,
  canSignOffBankStatements = false,
  currentUser = {},
  onInspectJournalAsOf = () => {},
  onOpenTxInJournal = () => {},
  isAr = true,
}) {
  const dialogRef = useRef(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    if (isOpen && bankAccount && !dialog.open) {
      dialog.showModal();
    } else if ((!isOpen || !bankAccount) && dialog.open) {
      dialog.close();
    }
    return undefined;
  }, [isOpen, bankAccount]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return undefined;
    let pressedOutside = false;
    const isOutside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onDown = (e) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e) => {
      if (pressedOutside && isOutside(e)) dialog.close();
      pressedOutside = false;
    };
    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, []);

  const bankGroup = inferBankGroup(bankAccount || {});
  const brand = resolveBankGroupBrand(bankGroup, bankConfig);

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-labelledby={titleId}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
      dir={isAr ? 'rtl' : 'ltr'}
      className="m-auto w-[min(1380px,calc(100vw-1.5rem))] max-h-[92dvh] rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl p-0 overflow-hidden open:flex open:flex-col"
    >
      <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 bg-slate-900 text-white shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          {bankAccount && (
            <BankGroupAvatar bankGroup={bankGroup} brandOverride={brand} size="md" />
          )}
          <div className="min-w-0">
            <h1 id={titleId} className="text-base font-black truncate">
              {isAr ? 'كشوف الحساب وتقويم التغطية' : 'Bank Statements & Coverage Calendar'}
            </h1>
            {bankAccount && (
              <div className="text-[11px] text-slate-300 truncate flex items-center gap-2">
                <span>{getAccountDisplayName(bankAccount, isAr)}</span>
                <span className="px-1.5 py-0.5 rounded bg-white/10 font-mono text-[10px]">
                  {bankAccount.accountNumber || bankAccount.id}
                </span>
              </div>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          aria-label={isAr ? 'إغلاق' : 'Close'}
          className="p-2 rounded-xl bg-white/10 hover:bg-rose-500/80 text-white transition cursor-pointer shrink-0"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 sm:p-5 bg-slate-50/40">
        {bankAccount && (
          <BankStatementsWorkspace
            banksList={banksList}
            bankConfig={bankConfig}
            bankTransactions={bankTransactions}
            bankStatements={bankStatements}
            accountsList={accountsList}
            clientsList={clientsList}
            suppliersList={suppliersList}
            cashSafesList={cashSafesList}
            costCentersList={costCentersList}
            accountingLinks={accountingLinks}
            permissions={permissions}
            lockedAccountId={bankAccount.id}
            canEditBankTx={canEditBankTx}
            canSignOffBankStatements={canSignOffBankStatements}
            currentUser={currentUser}
            onInspectJournalAsOf={(seed) => {
              dialogRef.current?.close();
              onInspectJournalAsOf(seed);
            }}
            onOpenTxInJournal={(txId) => {
              dialogRef.current?.close();
              onOpenTxInJournal(txId);
            }}
            isAr={isAr}
          />
        )}
      </div>
    </dialog>
  );
}

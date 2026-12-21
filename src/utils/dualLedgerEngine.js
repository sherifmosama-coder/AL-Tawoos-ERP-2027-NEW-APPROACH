/**
 * dualLedgerEngine.js
 * -----------------------------------------------------------------------------
 * Dual-Ledger Architecture Engine for Al-Tawoos ERP
 *
 * Implements two visibility tiers:
 * 1. Standard View (Default):
 *    - The default baseline for all screens, trial balances, general ledger,
 *      financial statements, and printouts.
 *    - Automatically excludes operational records that bypassed VAT / tax integration.
 *
 * 2. Consolidated View:
 *    - The full operational and financial records.
 *    - Accessible via the discreet lock gesture using the administrator passcode.
 *    - Server-side salted hash verification (`financeVerifyMasterLedgerPin` / `financeSetMasterLedgerPin`).
 */

import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase.js';

export const LEDGER_MODES = {
  OFFICIAL: 'official',
  MASTER: 'master',
  STANDARD: 'official',
  CONSOLIDATED: 'master'
};

const SESSION_KEY_UNLOCKED = 'tawoos_master_ledger_unlocked';
const SESSION_KEY_MODE = 'tawoos_active_ledger_mode';
const LEDGER_CHANGE_EVENT = 'tawoos_ledger_mode_changed';

/**
 * Legacy helper retained as a safe no-op (passcodes are verified server-side only).
 */
export function initPasscodeListener() {
  // No-op: never expose passcodes to client storage or Firestore listeners
}

export function syncMasterPinFromFirestore() {
  return null;
}

/**
 * Never exposes the configured PIN to the client bundle or browser storage.
 */
export function getMasterPin() {
  return '';
}

/**
 * Rotates the Master Ledger passcode via General-Admin-only Cloud Function
 * (`system_secrets/ledger_security` salted scrypt hash).
 */
export async function saveMasterPinToFirestore(newPin, currentUser = null) {
  const cleanPin = String(newPin || '').trim();
  if (!/^\d{4,8}$/.test(cleanPin)) {
    throw new Error('Passcode must be 4 to 8 numeric digits');
  }

  const setPinFn = httpsCallable(functions, 'financeSetMasterLedgerPin');
  await setPinFn({
    newPin: cleanPin,
    ...(currentUser && typeof currentUser === 'object' ? { currentUser } : {}),
  });
  return true;
}

/**
 * Validates entered passcode against the server-side salted hash (`financeVerifyMasterLedgerPin`).
 */
export async function verifyMasterPin(enteredPin) {
  const cleanPin = String(enteredPin || '').trim();
  if (!/^\d{4,8}$/.test(cleanPin)) return false;
  const verifyFn = httpsCallable(functions, 'financeVerifyMasterLedgerPin');
  const res = await verifyFn({ pin: cleanPin });
  return Boolean(res?.data?.valid);
}

/**
 * Checks if the Consolidated View is currently unlocked in this browser session
 */
export function isMasterUnlocked() {
  if (typeof window === 'undefined') return false;
  return sessionStorage.getItem(SESSION_KEY_UNLOCKED) === 'true';
}

/**
 * Retrieves the currently active ledger mode ('official' | 'master')
 */
export function getActiveLedgerMode() {
  if (typeof window === 'undefined') return LEDGER_MODES.OFFICIAL;
  if (!isMasterUnlocked()) {
    return LEDGER_MODES.OFFICIAL;
  }
  return sessionStorage.getItem(SESSION_KEY_MODE) || LEDGER_MODES.MASTER;
}

/**
 * Unlocks the Consolidated View for the active session
 */
export function unlockMasterLedger() {
  if (typeof window === 'undefined') return;
  sessionStorage.setItem(SESSION_KEY_UNLOCKED, 'true');
  sessionStorage.setItem(SESSION_KEY_MODE, LEDGER_MODES.MASTER);
  dispatchLedgerModeChange();
}

/**
 * Locks back to Standard View immediately
 */
export function lockMasterLedger() {
  if (typeof window === 'undefined') return;
  sessionStorage.removeItem(SESSION_KEY_UNLOCKED);
  sessionStorage.setItem(SESSION_KEY_MODE, LEDGER_MODES.OFFICIAL);
  dispatchLedgerModeChange();
}

/**
 * Switches between 'official' and 'master' if unlocked
 */
export function setActiveLedgerMode(mode) {
  if (typeof window === 'undefined') return;
  if (mode === LEDGER_MODES.MASTER && !isMasterUnlocked()) {
    console.warn('Cannot switch without unlocking');
    return;
  }
  sessionStorage.setItem(SESSION_KEY_MODE, mode);
  dispatchLedgerModeChange();
}

/**
 * Dispatches cross-component event on ledger mode change
 */
function dispatchLedgerModeChange() {
  if (typeof window === 'undefined') return;
  const event = new CustomEvent(LEDGER_CHANGE_EVENT, {
    detail: {
      mode: getActiveLedgerMode(),
      isUnlocked: isMasterUnlocked()
    }
  });
  window.dispatchEvent(event);
}

/**
 * Reactively subscribes to ledger mode & unlock changes
 */
export function subscribeToLedgerModeChange(callback) {
  if (typeof window === 'undefined') return () => {};
  const handler = (e) => {
    callback(e.detail);
  };
  window.addEventListener(LEDGER_CHANGE_EVENT, handler);
  return () => window.removeEventListener(LEDGER_CHANGE_EVENT, handler);
}

/**
 * Evaluates whether a transaction is officially tax-compliant
 */
export function isTransactionTaxOfficial(item) {
  if (!item) return false;

  // 1. Direct explicit boolean flag
  if (item.isTaxOfficial === true) return true;
  if (item.isTaxOfficial === false) return false;

  // 2. Cash voucher tax document classification
  if (item.taxDocumentType === 'taxable') return true;
  if (item.taxDocumentType === 'non_taxable' || item.taxDocumentType === 'no_document') return false;

  // 3. Operational documents linked in accrual entries
  if (item.sourceGrn) {
    return Boolean(item.sourceGrn.isTaxOfficial);
  }
  if (item.rawTx) {
    return isTransactionTaxOfficial(item.rawTx);
  }

  // 4. Tax invoice number check
  if (item.taxInvoiceNumber && String(item.taxInvoiceNumber).trim().length > 0) {
    return true;
  }
  if (item.taxDetails && item.taxDetails.invoiceNumber) {
    return true;
  }

  // 5. VAT calculation check
  const totalVat = Number(item.financials?.totalVat) || Number(item.totalVat) || Number(item.taxDetails?.vatAmount) || 0;
  if (totalVat > 0) {
    return true;
  }

  return false;
}

/**
 * Filters unified journal entries based on active mode
 */
export function filterUnifiedJournalByLedger(entries = [], mode = LEDGER_MODES.OFFICIAL) {
  if (mode === LEDGER_MODES.MASTER) {
    return entries;
  }
  return entries.filter((entry) => isTransactionTaxOfficial(entry));
}

/**
 * Filters cash transactions
 */
export function filterCashTransactionsByLedger(transactions = [], mode = LEDGER_MODES.OFFICIAL) {
  if (mode === LEDGER_MODES.MASTER) {
    return transactions;
  }
  return transactions.filter((tx) => isTransactionTaxOfficial(tx));
}

/**
 * Filters journal entries
 */
export function filterJournalEntriesByLedger(journalEntries = [], mode = LEDGER_MODES.OFFICIAL) {
  if (mode === LEDGER_MODES.MASTER) {
    return journalEntries;
  }
  return journalEntries.filter((je) => isTransactionTaxOfficial(je));
}

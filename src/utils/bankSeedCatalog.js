import { collection, doc, setDoc, writeBatch } from 'firebase/firestore';
import { db } from '../firebase';
import { createEmptyRuleSpec } from './bankEngine';

export const SEED_BANK_ACCOUNTS = [
  {
    id: 'BANK-01',
    code: 'BANK-01',
    bankGroup: 'QNB',
    accountLabel: 'QNB current',
    bankNameAr: 'QNB الأهلي - الحساب الجاري',
    bankNameEn: 'QNB Alahli Current',
    accountNumber: '20317325582-52',
    currency: 'EGP',
    accountType: 'current',
    isCps: false,
    chequeBookEnabled: true,
    openingBalance: 589404.38,
    openingBalanceDate: '2025-01-01',
    branchName: 'Dandy Mega Mall',
    branchAddress: 'الكيلو 28 طريق اسكندرية الصحراوي',
  },
  {
    id: 'BANK-02',
    code: 'BANK-02',
    bankGroup: 'QNB',
    accountLabel: 'QNB Themar Fund',
    bankNameAr: 'QNB الأهلي - صندوق ثمار الاستثماري',
    bankNameEn: 'QNB Themar Fund',
    accountNumber: '23058169209-91',
    currency: 'EGP',
    accountType: 'investment',
    fundName: 'Themar Fund',
    unitBased: true,
    openingBalance: 701.3,
    openingBalanceDate: '2025-01-01',
    branchName: 'Dandy Mega Mall',
  },
  {
    id: 'BANK-03',
    code: 'BANK-03',
    bankGroup: 'QNB',
    accountLabel: 'QNB Equipments (Tahini machine)',
    bankNameAr: 'QNB - قرض معدات (ماكينة الطحينة)',
    bankNameEn: 'QNB Equipments (Tahini machine)',
    accountNumber: '24809994197-65',
    currency: 'EGP',
    accountType: 'loan',
    openingBalance: -24906,
    openingBalanceDate: '2025-01-01',
    branchName: 'Dandy Mega Mall',
  },
  {
    id: 'BANK-04',
    code: 'BANK-04',
    bankGroup: 'QNB',
    accountLabel: 'QNB CAR LOAN DABABA',
    bankNameAr: 'QNB - قرض سيارة دبابة',
    bankNameEn: 'QNB Car Loan Dababa',
    accountNumber: '24800167352-22',
    currency: 'EGP',
    accountType: 'loan',
    openingBalance: -10273.76,
    openingBalanceDate: '2025-01-01',
    branchName: 'Dandy Mega Mall',
  },
  {
    id: 'BANK-05',
    code: 'BANK-05',
    bankGroup: 'QNB',
    accountLabel: 'QNB OVERDRAFT',
    bankNameAr: 'QNB - جاري مدين (Overdraft 1)',
    bankNameEn: 'QNB Overdraft 1',
    accountNumber: '27759941315-77',
    currency: 'EGP',
    accountType: 'overdraft',
    openingBalance: 0,
    openingBalanceDate: '2025-01-01',
    branchName: 'Dandy Mega Mall',
  },
  {
    id: 'BANK-06',
    code: 'BANK-06',
    bankGroup: 'QNB',
    accountLabel: 'QNB CPS',
    bankNameAr: 'QNB - حساب المدفوعات الحكومية (CPS)',
    bankNameEn: 'QNB CPS (Tax Payments)',
    accountNumber: '20341502797-22',
    currency: 'EGP',
    accountType: 'current',
    isCps: true,
    chequeBookEnabled: false,
    openingBalance: 687.74,
    openingBalanceDate: '2025-01-01',
    branchName: 'Dandy Mega Mall',
  },
  {
    id: 'BANK-07',
    code: 'BANK-07',
    bankGroup: 'CIB',
    accountLabel: 'CIB current',
    bankNameAr: 'البنك التجاري الدولي CIB - الحساب الجاري',
    bankNameEn: 'CIB Current',
    accountNumber: '100013606611',
    currency: 'EGP',
    accountType: 'current',
    isCps: false,
    chequeBookEnabled: true,
    openingBalance: 337064.31,
    openingBalanceDate: '2025-01-01',
    branchName: 'German Chamber',
    branchAddress: '21 شارع سليمان أباظة - الدقي',
  },
  {
    id: 'BANK-08',
    code: 'BANK-08',
    bankGroup: 'NBE',
    accountLabel: 'NBE current',
    bankNameAr: 'البنك الأهلي المصري - الحساب الجاري',
    bankNameEn: 'NBE Current',
    accountNumber: '1833060262431900017',
    currency: 'EGP',
    accountType: 'current',
    isCps: false,
    chequeBookEnabled: true,
    openingBalance: 0,
    openingBalanceDate: '2025-01-01',
    branchName: 'Industrial Zone',
    branchAddress: 'المنطقة الصناعية الرابعة - مجمع البنوك - أكتوبر',
  },
  {
    id: 'BANK-09',
    code: 'BANK-09',
    bankGroup: 'NBE',
    accountLabel: 'NBE Purchasing OD',
    bankNameAr: 'الأهلي المصري - جاري مدين مشتريات',
    bankNameEn: 'NBE Purchasing Overdraft',
    accountNumber: '1832440262431900026',
    currency: 'EGP',
    accountType: 'overdraft',
    openingBalance: -940405.46,
    openingBalanceDate: '2025-01-01',
    branchName: 'Industrial Zone',
  },
  {
    id: 'BANK-10',
    code: 'BANK-10',
    bankGroup: 'NBE',
    accountLabel: 'NBE Cash OD',
    bankNameAr: 'الأهلي المصري - جاري مدين نقدي',
    bankNameEn: 'NBE Cash Overdraft',
    accountNumber: '1832440262431900015',
    currency: 'EGP',
    accountType: 'overdraft',
    openingBalance: -303804.54,
    openingBalanceDate: '2025-01-01',
    branchName: 'Industrial Zone',
  },
  {
    id: 'BANK-11',
    code: 'BANK-11',
    bankGroup: 'UNB',
    accountLabel: 'UNB current',
    bankNameAr: 'المصرف المتحد UNB - الحساب الجاري',
    bankNameEn: 'UNB Current',
    accountNumber: '71630590001',
    currency: 'EGP',
    accountType: 'current',
    isCps: false,
    chequeBookEnabled: true,
    openingBalance: 542.75,
    openingBalanceDate: '2025-01-01',
    branchName: 'Arkan Plaza',
    branchAddress: 'مدخل زايد 2 - محور 26 يوليو',
  },
  {
    id: 'BANK-12',
    code: 'BANK-12',
    bankGroup: 'CIB',
    accountLabel: 'CIB Osoul Fund',
    bankNameAr: 'CIB - صندوق استثمار أصول',
    bankNameEn: 'CIB Osoul Fund',
    accountNumber: 'Osoul / 100013606611',
    currency: 'EGP',
    accountType: 'investment',
    fundName: 'Osoul Fund',
    unitBased: true,
    openingBalance: 1944876.01,
    openingBalanceDate: '2025-01-01',
    branchName: 'German Chamber',
  },
  {
    id: 'BANK-13',
    code: 'BANK-13',
    bankGroup: 'QNB',
    accountLabel: 'QNB OVERDRAFT 2',
    bankNameAr: 'QNB - جاري مدين (Overdraft 2)',
    bankNameEn: 'QNB Overdraft 2',
    accountNumber: '27759941308-01',
    currency: 'EGP',
    accountType: 'overdraft',
    openingBalance: 0,
    openingBalanceDate: '2025-01-01',
    branchName: 'Dandy Mega Mall',
  },
  {
    id: 'BANK-14',
    code: 'BANK-14',
    bankGroup: 'QNB',
    accountLabel: 'QNB CAR LOAN NEW JUMBO',
    bankNameAr: 'QNB - قرض سيارة جامبو',
    bankNameEn: 'QNB Car Loan New Jumbo',
    accountNumber: '24893672879-22',
    currency: 'EGP',
    accountType: 'loan',
    installmentAmount: 9200,
    openingBalance: -343910.76,
    openingBalanceDate: '2025-01-01',
    branchName: 'Dandy Mega Mall',
  },
  {
    id: 'BANK-15',
    code: 'BANK-15',
    bankGroup: 'AAIB',
    accountLabel: 'AAIB Current',
    bankNameAr: 'العربي الأفريقي AAIB - الحساب الجاري',
    bankNameEn: 'AAIB Current',
    accountNumber: '1148029010010201',
    currency: 'EGP',
    accountType: 'current',
    isCps: false,
    chequeBookEnabled: true,
    openingBalance: 867.19,
    openingBalanceDate: '2025-01-01',
    branchName: 'Main Branch 5th Settlement',
    branchAddress: 'مبنى 192، التسعين الجنوبي – التجمع الخامس',
  },
  {
    id: 'BANK-16',
    code: 'BANK-16',
    bankGroup: 'AAIB',
    accountLabel: 'AAIB LOAN',
    bankNameAr: 'العربي الأفريقي AAIB - قرض التمويل',
    bankNameEn: 'AAIB Loan',
    accountNumber: '1148029010010202',
    currency: 'EGP',
    accountType: 'loan',
    openingBalance: 210681.48,
    openingBalanceDate: '2025-01-01',
    branchName: 'Main Branch 5th Settlement',
  },
  {
    id: 'BANK-17',
    code: 'BANK-17',
    bankGroup: 'NBE',
    accountLabel: 'NBE CPS',
    bankNameAr: 'الأهلي المصري - حساب المدفوعات الحكومية (CPS)',
    bankNameEn: 'NBE CPS (Tax Payments)',
    accountNumber: '1839700262431900018',
    currency: 'EGP',
    accountType: 'current',
    isCps: true,
    chequeBookEnabled: false,
    openingBalance: 283.74,
    openingBalanceDate: '2025-01-01',
    branchName: 'Industrial Zone',
  },
  {
    id: 'BANK-18',
    code: 'BANK-18',
    bankGroup: 'UNB',
    accountLabel: 'UNB LOAN',
    bankNameAr: 'المصرف المتحد UNB - قرض 1',
    bankNameEn: 'UNB Loan 1',
    accountNumber: '71630590001 -2',
    currency: 'EGP',
    accountType: 'loan',
    openingBalance: -277772,
    openingBalanceDate: '2025-01-01',
    branchName: 'Arkan Plaza',
  },
  {
    id: 'BANK-19',
    code: 'BANK-19',
    bankGroup: 'QNB',
    accountLabel: 'QNB Equipments (Vinegar machine)',
    bankNameAr: 'QNB - قرض معدات (ماكينة الخل)',
    bankNameEn: 'QNB Equipments (Vinegar machine)',
    accountNumber: '24802636626-22',
    currency: 'EGP',
    accountType: 'loan',
    openingBalance: -265833.23,
    openingBalanceDate: '2025-01-01',
    branchName: 'Dandy Mega Mall',
  },
  {
    id: 'BANK-20',
    code: 'BANK-20',
    bankGroup: 'AAIB',
    accountLabel: 'AAIB Real LOAN',
    bankNameAr: 'العربي الأفريقي AAIB - قرض عقاري',
    bankNameEn: 'AAIB Real Loan',
    accountNumber: 'LD2308886606',
    currency: 'EGP',
    accountType: 'loan',
    openingBalance: -1086119.38,
    openingBalanceDate: '2025-01-01',
    branchName: 'Main Branch 5th Settlement',
  },
  {
    id: 'BANK-21',
    code: 'BANK-21',
    bankGroup: 'CIB',
    accountLabel: 'CIB LOAN',
    bankNameAr: 'CIB - قرض التمويل',
    bankNameEn: 'CIB Loan',
    accountNumber: '100061777142',
    currency: 'EGP',
    accountType: 'loan',
    chequeBookEnabled: true,
    openingBalance: 0,
    openingBalanceDate: '2025-01-01',
    branchName: 'German Chamber',
  },
  {
    id: 'BANK-22',
    code: 'BANK-22',
    bankGroup: 'CIB',
    accountLabel: 'CIB Real Loan',
    bankNameAr: 'CIB - قرض تمويل أصول',
    bankNameEn: 'CIB Real Loan',
    accountNumber: 'LD2406000849',
    currency: 'EGP',
    accountType: 'loan',
    installmentAmount: 100000,
    openingBalance: -1500000,
    openingBalanceDate: '2025-01-01',
    branchName: 'German Chamber',
  },
  {
    id: 'BANK-23',
    code: 'BANK-23',
    bankGroup: 'UNB',
    accountLabel: 'UNB LOAN 2',
    bankNameAr: 'المصرف المتحد UNB - قرض 2',
    bankNameEn: 'UNB Loan 2',
    accountNumber: '71630590001 -3',
    currency: 'EGP',
    accountType: 'loan',
    openingBalance: 0,
    openingBalanceDate: '2025-01-01',
    branchName: 'Arkan Plaza',
  },
  {
    id: 'BANK-24',
    code: 'BANK-24',
    bankGroup: 'UNB',
    accountLabel: 'UNB LOAN Daman NO 12448',
    bankNameAr: 'المصرف المتحد UNB - قرض ضمان رقم 12448',
    bankNameEn: 'UNB Loan Daman No. 12448',
    accountNumber: '71630590001 -3D',
    currency: 'EGP',
    accountType: 'loan',
    openingBalance: 0,
    openingBalanceDate: '2025-01-01',
    branchName: 'Arkan Plaza',
  },
  {
    id: 'BANK-25',
    code: 'BANK-25',
    bankGroup: 'CIB',
    accountLabel: 'CIB Takamol fund',
    bankNameAr: 'CIB - صندوق استثمار تكامل',
    bankNameEn: 'CIB Takamol Fund',
    accountNumber: 'Takamol / 100013606611',
    currency: 'EGP',
    accountType: 'investment',
    fundName: 'Takamol Fund',
    unitBased: true,
    openingBalance: 0,
    openingBalanceDate: '2025-01-01',
    branchName: 'German Chamber',
  },
];

export const SEED_COUNTERPARTY_BANKS = [
  { id: 'CP-CIB', code: 'CIB', nameAr: 'البنك التجاري الدولي CIB', nameEn: 'CIB', isActive: true },
  { id: 'CP-HSBC', code: 'HSBC', nameAr: 'HSBC مصر', nameEn: 'HSBC', isActive: true },
  { id: 'CP-QNB', code: 'QNB', nameAr: 'QNB الأهلي', nameEn: 'QNB', isActive: true },
  { id: 'CP-NBE', code: 'NBE', nameAr: 'البنك الأهلي المصري NBE', nameEn: 'NBE', isActive: true },
  { id: 'CP-ADIB', code: 'ADIB', nameAr: 'مصرف أبو ظبي الإسلامي ADIB', nameEn: 'ADIB', isActive: true },
  { id: 'CP-ALMASHREQ', code: 'AL_MASHREQ', nameAr: 'بنك المشرق', nameEn: 'Al Mashreq', isActive: true },
  { id: 'CP-UNB', code: 'UNB', nameAr: 'المصرف المتحد UNB', nameEn: 'UNB', isActive: true },
  { id: 'CP-BDC', code: 'BANQUE_DU_CAIRE', nameAr: 'بنك القاهرة', nameEn: 'Banque du Caire', isActive: true },
  { id: 'CP-AAIB', code: 'AAIB', nameAr: 'البنك العربي الأفريقي AAIB', nameEn: 'AAIB', isActive: true },
  { id: 'CP-AUB', code: 'AUB', nameAr: 'الأهلي المتحد', nameEn: 'Ahli United Bank', isActive: true },
  { id: 'CP-SCB', code: 'SCB', nameAr: 'بنك قناة السويس', nameEn: 'Suez Canal Bank', isActive: true },
  { id: 'CP-ABK', code: 'ABK', nameAr: 'الأهلي الكويتي', nameEn: 'Al Ahli Bank of Kuwait', isActive: true },
  { id: 'CP-SAIB', code: 'SAIB', nameAr: 'بنك SAIB', nameEn: 'SAIB', isActive: true },
  { id: 'CP-FAB', code: 'FAB', nameAr: 'بنك أبوظبي الأول FAB', nameEn: 'First Abu Dhabi Bank', isActive: true },
  { id: 'CP-AWB', code: 'ATTIGARIWAFA', nameAr: 'التجاري وفا بنك', nameEn: 'Attijariwafa Bank', isActive: true },
  { id: 'CP-EGBANK', code: 'EGBANK', nameAr: 'البنك المصري الخليجي EGBANK', nameEn: 'EG Bank', isActive: true },
  { id: 'CP-BARAKA', code: 'AL_BARAKA', nameAr: 'بنك البركة', nameEn: 'Al Baraka Bank', isActive: true },
  { id: 'CP-BM', code: 'BANQUE_MISR', nameAr: 'بنك مصر', nameEn: 'Banque Misr', isActive: true },
  { id: 'CP-ADCB', code: 'ADCB', nameAr: 'بنك أبوظبي التجاري ADCB', nameEn: 'ADCB Egypt', isActive: true },
];

export const SEED_CHEQUE_BOOK_RANGES = [
  {
    id: 'CHQB-01',
    bankGroup: 'CIB',
    accountId: 'BANK-21',
    accountLabel: 'CIB LOAN',
    fromSerial: 303312697,
    toSerial: 303312720,
    isActive: true,
    notes: 'Seeded from BANKS 25-26 Bank Serials #3',
  },
  {
    id: 'CHQB-02',
    bankGroup: 'AAIB',
    accountId: 'BANK-15',
    accountLabel: 'AAIB Current',
    fromSerial: 923032185,
    toSerial: 923032221,
    isActive: true,
    notes: 'Seeded from BANKS 25-26 Bank Serials #4',
  },
  {
    id: 'CHQB-03',
    bankGroup: 'UNB',
    accountId: 'BANK-11',
    accountLabel: 'UNB current',
    fromSerial: 5913776,
    toSerial: 5913781,
    isActive: true,
    notes: 'Seeded from BANKS 25-26 Bank Serials #5',
  },
  {
    id: 'CHQB-04',
    bankGroup: 'QNB',
    accountId: 'BANK-01',
    accountLabel: 'QNB current',
    fromSerial: 68096944,
    toSerial: 68097043,
    isActive: true,
    notes: 'Seeded from BANKS 25-26 Bank Serials #6',
  },
  {
    id: 'CHQB-05',
    bankGroup: 'CIB',
    accountId: 'BANK-07',
    accountLabel: 'CIB current',
    fromSerial: 543351393,
    toSerial: 543351440,
    isActive: true,
    notes: 'Seeded from BANKS 25-26 Bank Serials #7',
  },
];

export const SEED_BANK_RULES = {
  QNB: {
    cheque_in: {
      sameBank: createEmptyRuleSpec({ feeMode: 'none', clearingDays: 0, dayMode: 'working_days' }),
      otherBank: createEmptyRuleSpec({ feeMode: 'fixed', fixedAmount: 25, clearingDays: 2, dayMode: 'working_days' }),
      counterpartyOverrides: {
        HSBC: createEmptyRuleSpec({ feeMode: 'fixed', fixedAmount: 25, clearingDays: 2, dayMode: 'working_days' }),
      },
    },
    cheque_out: {
      sameBank: createEmptyRuleSpec({ feeMode: 'none', clearingDays: 0, dayMode: 'working_days' }),
      otherBank: createEmptyRuleSpec({ feeMode: 'none', clearingDays: 1, dayMode: 'working_days' }),
      counterpartyOverrides: {},
    },
    transfer_in: {
      sameBank: createEmptyRuleSpec({ feeMode: 'none', clearingDays: 0, dayMode: 'working_days' }),
      otherBank: createEmptyRuleSpec({ feeMode: 'fixed', fixedAmount: 10, clearingDays: 0, dayMode: 'working_days' }),
      counterpartyOverrides: {},
    },
    transfer_out: {
      sameBank: createEmptyRuleSpec({ feeMode: 'none', clearingDays: 0, dayMode: 'working_days' }),
      otherBank: createEmptyRuleSpec({
        feeMode: 'percent',
        percentRate: 0.15,
        minFee: 10,
        maxFee: 150,
        clearingDays: 1,
        dayMode: 'working_days',
      }),
      counterpartyOverrides: {},
    },
  },
  CIB: {
    cheque_in: {
      sameBank: createEmptyRuleSpec({ feeMode: 'none', clearingDays: 0, dayMode: 'working_days' }),
      otherBank: createEmptyRuleSpec({ feeMode: 'fixed', fixedAmount: 25, clearingDays: 2, dayMode: 'working_days' }),
      counterpartyOverrides: {},
    },
    transfer_in: {
      sameBank: createEmptyRuleSpec({ feeMode: 'none', clearingDays: 0, dayMode: 'working_days' }),
      otherBank: createEmptyRuleSpec({ feeMode: 'fixed', fixedAmount: 10, clearingDays: 0, dayMode: 'working_days' }),
      counterpartyOverrides: {},
    },
    transfer_out: {
      sameBank: createEmptyRuleSpec({ feeMode: 'none', clearingDays: 0, dayMode: 'working_days' }),
      otherBank: createEmptyRuleSpec({
        feeMode: 'percent',
        percentRate: 0.15,
        minFee: 15,
        maxFee: 200,
        clearingDays: 1,
        dayMode: 'working_days',
      }),
      counterpartyOverrides: {},
    },
  },
  NBE: {
    cheque_in: {
      sameBank: createEmptyRuleSpec({ feeMode: 'none', clearingDays: 0, dayMode: 'working_days' }),
      otherBank: createEmptyRuleSpec({ feeMode: 'fixed', fixedAmount: 25, clearingDays: 2, dayMode: 'working_days' }),
      counterpartyOverrides: {},
    },
    transfer_out: {
      sameBank: createEmptyRuleSpec({ feeMode: 'none', clearingDays: 0, dayMode: 'working_days' }),
      otherBank: createEmptyRuleSpec({
        feeMode: 'percent',
        percentRate: 0.1,
        minFee: 10,
        maxFee: 120,
        clearingDays: 1,
        dayMode: 'working_days',
      }),
      counterpartyOverrides: {},
    },
  },
  UNB: {
    cheque_in: {
      sameBank: createEmptyRuleSpec({ feeMode: 'none', clearingDays: 0, dayMode: 'working_days' }),
      otherBank: createEmptyRuleSpec({ feeMode: 'fixed', fixedAmount: 25, clearingDays: 2, dayMode: 'working_days' }),
      counterpartyOverrides: {},
    },
    transfer_out: {
      sameBank: createEmptyRuleSpec({ feeMode: 'none', clearingDays: 0, dayMode: 'working_days' }),
      otherBank: createEmptyRuleSpec({
        feeMode: 'percent',
        percentRate: 0.15,
        minFee: 10,
        maxFee: 150,
        clearingDays: 1,
        dayMode: 'working_days',
      }),
      counterpartyOverrides: {},
    },
  },
  AAIB: {
    cheque_in: {
      sameBank: createEmptyRuleSpec({ feeMode: 'none', clearingDays: 0, dayMode: 'working_days' }),
      otherBank: createEmptyRuleSpec({ feeMode: 'fixed', fixedAmount: 25, clearingDays: 2, dayMode: 'working_days' }),
      counterpartyOverrides: {},
    },
    transfer_out: {
      sameBank: createEmptyRuleSpec({ feeMode: 'none', clearingDays: 0, dayMode: 'working_days' }),
      otherBank: createEmptyRuleSpec({
        feeMode: 'percent',
        percentRate: 0.15,
        minFee: 10,
        maxFee: 150,
        clearingDays: 1,
        dayMode: 'working_days',
      }),
      counterpartyOverrides: {},
    },
  },
};

/**
 * Idempotently seeds `corporate_banks` (SSOT) and `system_config/bank_configuration`
 * using the extracted BANKS 25-26 Index & Bank Serials catalog.
 */
/**
 * Idempotently seeds `corporate_banks` (SSOT) and `system_config/bank_configuration`
 * using the user's customized selections from BANKS 25-26 Index & Bank Serials.
 */
export async function seedBanksCatalogFromSheet({
  existingBanks = [],
  existingConfig = {},
  overwriteAccounts = false,
  accountsToImport = SEED_BANK_ACCOUNTS,
  bankRulesToImport = SEED_BANK_RULES,
  ruleActionByBank = null,
  chequeBooksToImport = SEED_CHEQUE_BOOK_RANGES,
  chequeBookDuplicateAction = 'skip',
  counterpartyBanksToImport = SEED_COUNTERPARTY_BANKS,
  counterpartyDuplicateAction = 'skip',
  currentUser = null,
}) {
  const nowIso = new Date().toISOString();
  const byAccNumber = new Map();
  const byId = new Map();
  existingBanks.forEach((b) => {
    if (b.accountNumber) byAccNumber.set(String(b.accountNumber).trim(), b);
    byId.set(b.id, b);
  });

  const batch = writeBatch(db);
  let accountsCreated = 0;
  let accountsUpdated = 0;
  let accountsSkipped = 0;
  const resolvedAccountIdBySeedId = {};

  (accountsToImport || []).forEach((seedAcc) => {
    const matched = byAccNumber.get(String(seedAcc.accountNumber || '').trim()) || byId.get(seedAcc.id);
    const targetId = matched?.id || seedAcc.id;
    resolvedAccountIdBySeedId[seedAcc.id] = targetId;

    const action = seedAcc.existingAction || (overwriteAccounts ? 'overwrite' : 'skip');
    if (matched && action === 'skip') {
      accountsSkipped += 1;
      return;
    }

    const { include: _inc, existingAction: _act, ...cleanSeedAcc } = seedAcc;
    const openingNum = Number(cleanSeedAcc.openingBalance) || 0;
    const payload = {
      ...cleanSeedAcc,
      id: targetId,
      code: matched?.code || cleanSeedAcc.code || targetId,
      bankGroup: String(cleanSeedAcc.bankGroup || 'OTHER').trim().toUpperCase(),
      openingBalance: openingNum,
      isActive: matched ? matched.isActive !== false : true,
      isBank: true,
      currentBalance:
        typeof matched?.currentBalance === 'number'
          ? matched.currentBalance
          : openingNum,
      updatedAt: nowIso,
      updatedBy: currentUser?.id || 'system_seed',
    };
    if (!matched) {
      payload.createdAt = nowIso;
      accountsCreated += 1;
    } else {
      accountsUpdated += 1;
    }
    batch.set(doc(collection(db, 'corporate_banks'), targetId), payload, { merge: true });
  });

  if (accountsCreated + accountsUpdated > 0) {
    await batch.commit();
  }

  const existingCp = Array.isArray(existingConfig?.counterpartyBanks) ? existingConfig.counterpartyBanks : [];
  const cpByCode = new Map(existingCp.map((c) => [c.code, c]));
  (counterpartyBanksToImport || []).forEach((cp) => {
    const exists = cpByCode.has(cp.code);
    if (!exists || counterpartyDuplicateAction === 'overwrite') {
      const { include: _inc, ...cleanCp } = cp;
      cpByCode.set(cleanCp.code, cleanCp);
    }
  });

  const existingBooks = Array.isArray(existingConfig?.chequeBookRanges) ? existingConfig.chequeBookRanges : [];
  const bookById = new Map(existingBooks.map((b) => [b.id, b]));
  (chequeBooksToImport || []).forEach((book) => {
    const { include: _inc, ...cleanBook } = book;
    const mappedAccId = resolvedAccountIdBySeedId[cleanBook.accountId] || cleanBook.accountId;
    const existingMatch = existingBooks.find(
      (eb) =>
        eb.id === cleanBook.id ||
        (eb.accountId === mappedAccId &&
          Number(eb.fromSerial) === Number(cleanBook.fromSerial) &&
          Number(eb.toSerial) === Number(cleanBook.toSerial))
    );
    if (!existingMatch || chequeBookDuplicateAction === 'overwrite') {
      const targetBookId = existingMatch?.id || cleanBook.id;
      bookById.set(targetBookId, { ...cleanBook, id: targetBookId, accountId: mappedAccId });
    }
  });

  const mergedRules = { ...(existingConfig?.bankRules || {}) };
  Object.entries(bankRulesToImport || {}).forEach(([bankCode, ruleSet]) => {
    const action = ruleActionByBank?.[bankCode] || 'fill_missing';
    if (action === 'skip') return;
    if (action === 'overwrite') {
      mergedRules[bankCode] = { ...ruleSet };
    } else {
      mergedRules[bankCode] = {
        ...ruleSet,
        ...(mergedRules[bankCode] || {}),
      };
    }
  });

  await setDoc(
    doc(db, 'system_config', 'bank_configuration'),
    {
      id: 'bank_configuration',
      bankRules: mergedRules,
      accountRuleOverrides: existingConfig?.accountRuleOverrides || {},
      counterpartyBanks: Array.from(cpByCode.values()),
      chequeBookRanges: Array.from(bookById.values()),
      updatedAt: nowIso,
      updatedBy: currentUser?.id || 'system_seed',
    },
    { merge: true }
  );

  return {
    accountsCreated,
    accountsUpdated,
    accountsSkipped,
    totalCounterpartyBanks: cpByCode.size,
    totalChequeBooks: bookById.size,
  };
}

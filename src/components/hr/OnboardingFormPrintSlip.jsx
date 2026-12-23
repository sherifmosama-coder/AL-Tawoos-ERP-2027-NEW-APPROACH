import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X, Globe } from 'lucide-react';
import { useCompanyProfile } from '../../hooks/useCompanyProfile';
import { getCompanyLogoSrc, getCompanyLogoFallbackSrc } from '../../utils/brandLogos';
import {
  HR_DOCUMENT_TYPES,
  HR_GENDER_OPTIONS,
  HR_MARITAL_STATUS_OPTIONS,
  HR_MILITARY_STATUS_OPTIONS,
} from '../../utils/hrHelpers';

const ONBOARDING_CONTRACT_OPTIONS = [
  { value: 'full_time', labelAr: 'دوام كامل', labelEn: 'Full Time' },
  { value: 'part_time', labelAr: 'دوام جزئي', labelEn: 'Part Time' },
];

function ToggleGroupField({ label, options, selectedValue = '', isAr = true, wide = false }) {
  return (
    <div className={wide ? 'col-span-2' : ''}>
      <div className="text-[9.5px] font-bold text-slate-600 mb-0.5">{label}</div>
      <div className="min-h-[24px] px-2 py-1 border border-slate-300 rounded bg-white flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-semibold text-slate-800">
        {options.map((opt) => (
          <span key={opt.value} className="inline-flex items-center gap-1 whitespace-nowrap">
            <span className="w-3 h-3 border border-slate-500 rounded-xs inline-flex items-center justify-center text-[8px] font-black leading-none shrink-0">
              {selectedValue === opt.value ? '✓' : ''}
            </span>
            <span>{isAr ? opt.labelAr : opt.labelEn}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function FillField({ label, value = '', wide = false, mono = false }) {
  return (
    <div className={wide ? 'col-span-2' : ''}>
      <div className="text-[9.5px] font-bold text-slate-600 mb-0.5">{label}</div>
      <div
        className={`min-h-[24px] px-2 py-1 border border-slate-300 rounded bg-white text-[11px] font-semibold text-slate-900 ${
          mono ? 'font-mono' : ''
        }`}
      >
        {value || '\u00A0'}
      </div>
    </div>
  );
}

/**
 * Isolated bilingual A4 Onboarding Form printout for new employees to hand-fill.
 * Follows Al Tawoos light-fill / dark-ink print standard with in-modal AR/EN switch.
 */
export default function OnboardingFormPrintSlip({
  isOpen,
  onClose,
  employee = null,
  initialIsAr = true,
}) {
  const { companyProfile } = useCompanyProfile();
  const [printIsAr, setPrintIsAr] = useState(initialIsAr);

  if (!isOpen) return null;

  const isAr = printIsAr;
  const hr = employee?.hrProfile || {};
  const emergency = hr.emergencyContact || {};
  const bank = hr.bankAccount || {};

  const companyName = isAr
    ? companyProfile?.nameAr || companyProfile?.companyNameAr || 'شركة الطاووس'
    : companyProfile?.nameEn || companyProfile?.companyNameEn || 'Al Tawoos Company';

  const handlePrint = () => {
    window.print();
  };

  const attachedDocTypes = new Set(
    (Array.isArray(hr.documents) ? hr.documents : []).map((d) => d?.type).filter(Boolean)
  );

  const sheetContent = (
    <div
      className="onboarding-print-sheet bg-white text-slate-900 p-6 sm:p-7 max-w-[210mm] mx-auto space-y-3.5 text-[11px]"
      dir={isAr ? 'rtl' : 'ltr'}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-4 border-b-2 border-slate-900 pb-3">
        <div className="flex items-center gap-3">
          <img
            src={getCompanyLogoSrc(isAr)}
            onError={(e) => {
              e.currentTarget.src = getCompanyLogoFallbackSrc(isAr);
            }}
            alt={companyName}
            className="h-11 object-contain"
          />
          <div>
            <h1 className="text-base font-black text-slate-900">
              {isAr ? 'استمارة تعيين واستيفاء بيانات موظف جديد' : 'New Employee Onboarding Form'}
            </h1>
            <div className="text-[10.5px] font-bold text-slate-600">{companyName}</div>
          </div>
        </div>
        <div className="text-end text-[10px] font-mono text-slate-600 shrink-0">
          <span>{isAr ? 'التاريخ:' : 'Date:'} </span>
          <span dir="ltr">____ / ____ / 20__</span>
        </div>
      </div>

      {/* Section 1: Personal & Identity */}
      <section className="space-y-1.5 break-inside-avoid">
        <h2 className="text-[11px] font-black text-slate-900 bg-slate-100 border border-slate-300 px-2.5 py-1 rounded">
          {isAr ? '1. البيانات الشخصية والتعريفية' : '1. Personal & Identity Information'}
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <FillField label={isAr ? 'الاسم رباعي (عربي) *' : 'Full Name (Arabic) *'} value={employee?.nameAr} wide />
          <FillField label={isAr ? 'الاسم (إنجليزي)' : 'Full Name (English)'} value={employee?.nameEn} wide />
          <FillField label={isAr ? 'الرقم القومي *' : 'National ID *'} value={hr.nationalId} mono />
          <FillField label={isAr ? 'تاريخ الميلاد' : 'Date of Birth'} value={hr.dateOfBirth} mono />
          <ToggleGroupField
            label={isAr ? 'النوع' : 'Gender'}
            options={HR_GENDER_OPTIONS}
            selectedValue={hr.gender}
            isAr={isAr}
            wide
          />
          <ToggleGroupField
            label={isAr ? 'الحالة الاجتماعية' : 'Marital Status'}
            options={HR_MARITAL_STATUS_OPTIONS}
            selectedValue={hr.maritalStatus}
            isAr={isAr}
            wide
          />
          <ToggleGroupField
            label={isAr ? 'الموقف التجنيدي' : 'Military Status'}
            options={HR_MILITARY_STATUS_OPTIONS}
            selectedValue={hr.militaryStatus}
            isAr={isAr}
            wide
          />
          <FillField label={isAr ? 'رقم الهاتف *' : 'Phone *'} value={employee?.phone} mono />
          <FillField label={isAr ? 'هاتف إضافي' : 'Secondary Phone'} value={hr.secondaryPhone} mono />
          <FillField label={isAr ? 'المدينة / المنطقة' : 'City / Area'} value={hr.cityArea} />
          <FillField label={isAr ? 'المؤهل الدراسي' : 'Education'} value={hr.education} />
          <FillField label={isAr ? 'العنوان بالتفصيل' : 'Home Address'} value={hr.homeAddress} wide />
          <FillField label={isAr ? 'حساب Gmail / بريد إلكتروني' : 'Gmail / Email'} value={employee?.email} mono wide />
        </div>
      </section>

      {/* Section 2: Emergency Contact */}
      <section className="space-y-1.5 break-inside-avoid">
        <h2 className="text-[11px] font-black text-slate-900 bg-slate-100 border border-slate-300 px-2.5 py-1 rounded">
          {isAr ? '2. بيانات التواصل في حالات الطوارئ' : '2. Emergency Contact'}
        </h2>
        <div className="grid grid-cols-3 gap-2">
          <FillField label={isAr ? 'الاسم' : 'Contact Name'} value={emergency.name} />
          <FillField label={isAr ? 'صلة القرابة' : 'Relationship'} value={emergency.relationship} />
          <FillField label={isAr ? 'رقم الهاتف' : 'Phone Number'} value={emergency.phone} mono />
        </div>
      </section>

      {/* Section 3: Payment & Bank Account */}
      <section className="space-y-1.5 break-inside-avoid">
        <h2 className="text-[11px] font-black text-slate-900 bg-slate-100 border border-slate-300 px-2.5 py-1 rounded">
          {isAr
            ? '3. طريقة صرف الراتب والبيانات البنكية (بنك QNB فقط)'
            : '3. Salary Payment & Bank Account (QNB Only)'}
        </h2>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 px-1 py-0.5 text-[10.5px] font-bold">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 border border-slate-500 rounded-xs inline-block text-center leading-3 text-[9px]">
              {hr.paymentMethod === 'cash' ? '✓' : ''}
            </span>
            {isAr ? 'نقدي' : 'Cash'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 border border-slate-500 rounded-xs inline-block text-center leading-3 text-[9px]">
              {hr.paymentMethod === 'bank_transfer' ? '✓' : ''}
            </span>
            {isAr ? 'تحويل بنكي (بنك QNB — شريك صرف الرواتب)' : 'Bank Transfer (QNB — Payroll Partner)'}
          </span>
        </div>
        <div className="text-[9.5px] font-semibold text-slate-500 px-1">
          {isAr
            ? 'تُستكمل البيانات التالية فقط في حال امتلاك حساب في بنك QNB.'
            : 'Complete the fields below only if you hold a QNB bank account.'}
        </div>
        <div className="grid grid-cols-3 gap-2">
          <FillField label={isAr ? 'الفرع (QNB)' : 'Branch (QNB)'} value={bank.branch} />
          <FillField label={isAr ? 'اسم صاحب الحساب' : 'Account Holder'} value={bank.accountHolderName} />
          <FillField label={isAr ? 'رقم الحساب' : 'Account Number'} value={bank.accountNumber} mono />
          <FillField label={isAr ? 'IBAN' : 'IBAN'} value={bank.iban} mono wide />
          <FillField label={isAr ? 'Customer ID' : 'Customer ID'} value={bank.customerId} mono />
        </div>
      </section>

      {/* Section 4: HR Employment Details */}
      <section className="space-y-1.5 break-inside-avoid">
        <h2 className="text-[11px] font-black text-slate-900 bg-slate-100 border border-slate-300 px-2.5 py-1 rounded">
          {isAr ? '4. بيانات التعيين (تُستكمل بمعرفة الموارد البشرية)' : '4. Employment Details (HR Use)'}
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <FillField label={isAr ? 'القسم / الإدارة *' : 'Department *'} value={employee?.departmentNameAr} />
          <FillField label={isAr ? 'المسمى الوظيفي' : 'Job Title'} value={hr.jobTitle || employee?.jobTitle} />
          <FillField label={isAr ? 'تاريخ الالتحاق *' : 'Join Date *'} value={hr.joinDate || hr.hireDate} mono />
          <ToggleGroupField
            label={isAr ? 'نوع الدوام' : 'Employment Type'}
            options={ONBOARDING_CONTRACT_OPTIONS}
            selectedValue={hr.contractType}
            isAr={isAr}
          />
        </div>
      </section>

      {/* Section 5: Attached Documents Checklist */}
      <section className="space-y-1.5 break-inside-avoid">
        <h2 className="text-[11px] font-black text-slate-900 bg-slate-100 border border-slate-300 px-2.5 py-1 rounded">
          {isAr ? '5. المستندات المرفقة (ضع علامة أمام المستند المقدم)' : '5. Attached Documents Checklist'}
        </h2>
        <div className="grid grid-cols-2 gap-1.5">
          {HR_DOCUMENT_TYPES.filter((d) => d.requiredFromEmployee === true).map((d) => (
            <div
              key={d.id}
              className="flex items-center justify-between gap-2 px-2.5 py-1.5 border border-slate-300 rounded text-[10.5px]"
            >
              <span className="inline-flex items-center gap-2 font-semibold min-w-0">
                <span className="w-3.5 h-3.5 border border-slate-500 rounded-xs inline-flex items-center justify-center text-[9px] font-black leading-none shrink-0">
                  {attachedDocTypes.has(d.id) ? '✓' : ''}
                </span>
                <span className="truncate">{isAr ? d.labelAr : d.labelEn}</span>
              </span>
              {d.defaultRequiresRenewal ? (
                <span className="text-[9.5px] font-mono text-slate-500 shrink-0" dir="ltr">
                  {isAr ? 'انتهاء: __/__/__' : 'Exp: __/__/__'}
                </span>
              ) : null}
            </div>
          ))}
          <div className="col-span-2 flex items-center justify-between gap-2 px-2.5 py-1.5 border border-dashed border-slate-400 rounded text-[10.5px]">
            <span className="inline-flex items-center gap-2 font-semibold text-slate-700 w-full">
              <span className="w-3.5 h-3.5 border border-slate-500 rounded-xs inline-block shrink-0" />
              <span className="shrink-0">{isAr ? 'مستندات أخرى:' : 'Other Documents:'}</span>
              <span className="flex-1 border-b border-dotted border-slate-400 h-3" />
            </span>
          </div>
        </div>
      </section>

      {/* Section 6: Signatures */}
      <section className="grid grid-cols-3 gap-4 pt-4 break-inside-avoid">
        <div className="border-t border-slate-400 pt-1.5 text-center text-[10.5px] font-bold text-slate-700">
          {isAr ? 'توقيع الموظف' : 'Employee Signature'}
        </div>
        <div className="border-t border-slate-400 pt-1.5 text-center text-[10.5px] font-bold text-slate-700">
          {isAr ? 'الموارد البشرية' : 'HR Verification'}
        </div>
        <div className="border-t border-slate-400 pt-1.5 text-center text-[10.5px] font-bold text-slate-700">
          {isAr ? 'اعتماد المدير المباشر' : 'Manager Approval'}
        </div>
      </section>
    </div>
  );

  return (
    <>
      <style>{`
        @media screen {
          .onboarding-print-portal { display: none !important; }
        }
        @media print {
          body > *:not(.onboarding-print-portal) { display: none !important; }
          .onboarding-print-portal {
            display: block !important;
            position: static !important;
            background: white !important;
          }
          @page { size: A4 portrait; margin: 8mm; }
        }
      `}</style>

      {/* Isolated Print Portal */}
      {createPortal(
        <div className="onboarding-print-portal">{sheetContent}</div>,
        document.body
      )}

      {/* Preview Modal */}
      <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5" dir={isAr ? 'rtl' : 'ltr'}>
        <div className="bg-slate-100 rounded-3xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
          <div className="px-5 py-3 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <h3 className="text-sm font-black text-slate-900">
              {isAr ? 'معاينة وطباعة استمارة التعيين (A4)' : 'Onboarding Form Preview (A4)'}
            </h3>
            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setPrintIsAr(true)}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer inline-flex items-center gap-1 ${
                    printIsAr ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-white'
                  }`}
                >
                  <Globe className="w-3 h-3" />
                  عربي
                </button>
                <button
                  type="button"
                  onClick={() => setPrintIsAr(false)}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer ${
                    !printIsAr ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-white'
                  }`}
                >
                  EN
                </button>
              </div>
              <button
                type="button"
                onClick={handlePrint}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-extrabold cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{isAr ? 'طباعة' : 'Print'}</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-auto p-4 sm:p-6">
            <div className="shadow-md rounded-xl overflow-hidden border border-slate-200">
              {sheetContent}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

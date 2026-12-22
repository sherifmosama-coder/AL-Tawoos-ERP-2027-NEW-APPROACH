import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X, FileText } from 'lucide-react';
import { useCompanyProfile } from '../../hooks/useCompanyProfile';
import { getAccountDisplayName } from '../../utils/bankEngine';
import { generateQRCodeDataURL } from '../../utils/qrCodeGenerator';

function formatMoney(n) {
  return (Number(n) || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export default function BankStatementPrintSlip({
  isAr = true,
  account = null,
  reviewMode = 'UPCOMING', // 'DONE' | 'UPCOMING' | 'ALL'
  waterfall = null,
  currency = 'EGP',
  onClose,
}) {
  const { companyProfile } = useCompanyProfile();
  const [orientation, setOrientation] = useState('landscape');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const isLandscape = orientation === 'landscape';

  useEffect(() => {
    const currentOrigin = typeof window !== 'undefined' ? window.location.origin : 'https://al-tawoos-erp.web.app';
    const link = `${currentOrigin}/#banks?module=finance&subTab=statements&subSubTab=${encodeURIComponent(reviewMode)}`;
    generateQRCodeDataURL(link, { width: 120, margin: 1, errorCorrectionLevel: 'M' }).then(setQrDataUrl);
  }, [reviewMode]);

  if (typeof document === 'undefined' || !account || !waterfall) return null;

  const companyName = isAr
    ? companyProfile.tradeNameAr || companyProfile.legalName
    : companyProfile.tradeNameEn || companyProfile.legalName;

  const modeLabel =
    reviewMode === 'DONE'
      ? (isAr ? 'المنفذ وكشوف البنك (DONE)' : 'DONE & Bank Statements')
      : reviewMode === 'UPCOMING'
      ? (isAr ? 'التدفقات القادمة والعجز (Up Coming)' : 'Up Coming Waterfall & Shortfall Monitor')
      : (isAr ? 'التدفق التراكمي الكامل (ALL)' : 'ALL (3-Track Waterfall)');

  const printTimestamp = new Date().toLocaleString(isAr ? 'ar-EG' : 'en-US', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });

  const showDone = reviewMode === 'DONE' || reviewMode === 'ALL';
  const showUpcoming = reviewMode === 'UPCOMING' || reviewMode === 'ALL';
  const rows = waterfall.rows || [];
  const totalCols = 4 + (showDone ? 3 : 0) + (showUpcoming ? 6 : 0);
  const shortfallCount = rows.filter((r) => r.isShortfall).length;
  const maxDeficit = rows.reduce((m, r) => Math.max(m, Number(r.deficitAmount || 0)), 0);

  return createPortal(
    <div id="isolated-bank-statement-print-portal">
      <style
        dangerouslySetInnerHTML={{
          __html: `
        @media screen {
          #isolated-bank-statement-print-portal {
            position: fixed;
            inset: 0;
            z-index: 99999;
            background-color: rgba(15, 23, 42, 0.75);
            backdrop-filter: blur(4px);
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: flex-start;
            padding: 4.5rem 1.25rem 2.5rem;
            overflow-y: auto;
          }
          .a4-bank-canvas {
            background-color: #ffffff;
            width: 100%;
            max-width: ${isLandscape ? '297mm' : '210mm'};
            min-height: ${isLandscape ? '210mm' : '297mm'};
            padding: ${isLandscape ? '10mm 12mm' : '10mm 10mm'};
            box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.25);
            border-radius: 10px;
            box-sizing: border-box;
            flex-shrink: 0;
            transition: max-width 0.2s ease;
          }
        }

        @media print {
          @page {
            size: A4 ${orientation};
            margin: 8mm 10mm;
          }
          html, body {
            background: #ffffff !important;
            margin: 0 !important;
            padding: 0 !important;
            height: auto !important;
            min-height: 0 !important;
            overflow: visible !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          body > *:not(#isolated-bank-statement-print-portal) {
            display: none !important;
          }
          #isolated-bank-statement-print-portal {
            position: static !important;
            width: 100% !important;
            height: auto !important;
            min-height: 0 !important;
            margin: 0 !important;
            padding: 0 !important;
            background: transparent !important;
            overflow: visible !important;
            display: block !important;
          }
          .a4-bank-canvas {
            box-shadow: none !important;
            border: none !important;
            border-radius: 0 !important;
            padding: 0 !important;
            margin: 0 auto !important;
            width: 100% !important;
            max-width: 100% !important;
            min-height: 0 !important;
            height: auto !important;
          }
          .a4-bank-table thead {
            display: table-header-group;
          }
          .a4-bank-table tr {
            break-inside: avoid;
            page-break-inside: avoid;
          }
          .avoid-break {
            break-inside: avoid;
            page-break-inside: avoid;
          }
          .no-print {
            display: none !important;
          }
        }
      `,
        }}
      />

      {/* Screen Floating Action Bar */}
      <div
        className={`fixed top-3 right-4 left-4 z-50 flex flex-wrap items-center justify-between gap-2 mx-auto px-4 py-2 bg-slate-900/95 text-white rounded-2xl shadow-xl backdrop-blur-md no-print transition-all ${
          isLandscape ? 'max-w-[297mm]' : 'max-w-[210mm]'
        }`}
      >
        <div className="flex items-center gap-2">
          <FileText className="h-5 w-5 text-blue-400 shrink-0" />
          <span className="font-extrabold text-xs sm:text-sm">
            {isAr ? 'معاينة كشف البنك للطباعة (A4)' : 'Bank Statement Print Preview (A4)'}
          </span>
          <span className="text-[10px] bg-slate-800 text-slate-300 px-2 py-0.5 rounded-full font-mono">
            {rows.length} {isAr ? 'حركة' : 'txs'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center bg-slate-800 p-0.5 rounded-xl border border-slate-700 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setOrientation('portrait')}
              className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                !isLandscape ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-300 hover:text-white'
              }`}
            >
              {isAr ? 'عمودي' : 'Portrait'}
            </button>
            <button
              type="button"
              onClick={() => setOrientation('landscape')}
              className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                isLandscape ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-300 hover:text-white'
              }`}
            >
              {isAr ? 'أفقي' : 'Landscape'}
            </button>
          </div>
          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 px-4 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-black rounded-xl shadow-md transition cursor-pointer"
          >
            <Printer className="h-4 w-4" />
            <span>{isAr ? 'طباعة الآن' : 'Print Now'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-300 hover:text-white hover:bg-white/10 rounded-xl transition cursor-pointer"
            title={isAr ? 'إغلاق' : 'Close'}
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Printable A4 Sheet */}
      <div
        className={`a4-bank-canvas text-slate-900 text-xs font-sans ${isAr ? 'text-right' : 'text-left'}`}
        dir={isAr ? 'rtl' : 'ltr'}
      >
        {/* Header */}
        <div className="border-b-2 border-slate-900 pb-3 mb-3 flex items-start justify-between gap-4">
          <div className="space-y-1 max-w-[70%]">
            <h1 className="text-base sm:text-lg font-black text-slate-950 leading-snug">
              {companyName}
            </h1>
            <p className="text-[11px] font-bold text-blue-900">
              {getAccountDisplayName(account, isAr)} — {modeLabel}
            </p>
            <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-slate-600 font-mono">
              {account.accountNumber && <span>{account.accountNumber}</span>}
              <span>•</span>
              <span>{currency}</span>
              {waterfall.anchorDate && (
                <>
                  <span>•</span>
                  <span>
                    {isAr ? 'تاريخ الارتكاز:' : 'Anchor:'} {waterfall.anchorDate}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {qrDataUrl && (
              <div className="flex flex-col items-center gap-0.5">
                <img
                  src={qrDataUrl}
                  alt="QR"
                  className="w-14 h-14 border border-slate-300 rounded p-0.5 bg-white"
                />
                <span className="text-[9px] font-black text-slate-700">{isAr ? 'للنظام' : 'ERP'}</span>
              </div>
            )}
            <div className="text-end text-[9px] text-slate-500 font-mono">
              {printTimestamp}
            </div>
          </div>
        </div>

        {/* Summary Strip */}
        <div className="bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 mb-3 flex flex-wrap items-center justify-between gap-2 text-[10px]">
          <div className="flex items-center gap-4">
            <div>
              <span className="text-slate-500 block text-[9px]">
                {reviewMode === 'UPCOMING'
                  ? (isAr ? 'الرصيد المنفذ الحالي:' : 'Cleared Balance:')
                  : (isAr ? 'الرصيد الافتتاحي:' : 'Opening Balance:')}
              </span>
              <strong dir="ltr" className="font-mono text-xs text-slate-900 tabular-nums">
                {formatMoney(waterfall.anchorBalance)} {currency}
              </strong>
            </div>
            <div>
              <span className="text-slate-500 block text-[9px]">
                {isAr ? 'عدد الحركات:' : 'Transactions:'}
              </span>
              <strong className="font-mono text-xs text-slate-900">{rows.length}</strong>
            </div>
          </div>
          {shortfallCount > 0 && (
            <div className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-300 text-rose-800 font-bold flex items-center gap-1.5">
              <span>{isAr ? `حالات عجز متوقعة: ${shortfallCount}` : `Shortfalls: ${shortfallCount}`}</span>
              <span dir="ltr" className="font-mono font-black tabular-nums">
                (-{formatMoney(maxDeficit)} {currency})
              </span>
            </div>
          )}
        </div>

        {/* Table */}
        <table
          className={`a4-bank-table w-full table-fixed text-start border-collapse mb-3 ${
            reviewMode === 'ALL'
              ? isLandscape ? 'text-[8.5px]' : 'text-[7px]'
              : isLandscape ? 'text-[9.5px]' : 'text-[8px]'
          }`}
        >
          <thead>
            <tr className="bg-slate-100 text-slate-900 font-bold border-y-2 border-slate-900">
              <th className="py-1.5 px-1 text-start w-[10%]">{isAr ? 'المرجع' : '#'}</th>
              <th className="py-1.5 px-1 text-start w-[8%]">{isAr ? 'التاريخ' : 'Date'}</th>
              <th className="py-1.5 px-1 text-start w-[22%]">{isAr ? 'البيان' : 'Description'}</th>
              <th className="py-1.5 px-1 text-center w-[6%]">{isAr ? 'الحالة' : 'Status'}</th>
              {showDone && (
                <>
                  <th className="py-1.5 px-1 text-end bg-emerald-50/70">{isAr ? 'مدين منفذ' : 'Done Dr'}</th>
                  <th className="py-1.5 px-1 text-end bg-emerald-50/70">{isAr ? 'دائن منفذ' : 'Done Cr'}</th>
                  <th className="py-1.5 px-1 text-end bg-emerald-50 text-emerald-900">{isAr ? 'رصيد منفذ' : 'Done Bal'}</th>
                </>
              )}
              {showUpcoming && (
                <>
                  <th className="py-1.5 px-1 text-end bg-amber-50/70">{isAr ? 'مدين قادم' : 'NotYet Dr'}</th>
                  <th className="py-1.5 px-1 text-end bg-amber-50/70">{isAr ? 'دائن قادم' : 'NotYet Cr'}</th>
                  <th className="py-1.5 px-1 text-end bg-amber-50 text-amber-900">{isAr ? 'رصيد قادم' : 'NotYet Bal'}</th>
                  <th className="py-1.5 px-1 text-end bg-sky-50/70">{isAr ? 'مدين متوقع' : 'Exp Dr'}</th>
                  <th className="py-1.5 px-1 text-end bg-sky-50/70">{isAr ? 'دائن متوقع' : 'Exp Cr'}</th>
                  <th className="py-1.5 px-1 text-end bg-sky-50 text-sky-900">{isAr ? 'رصيد متوقع' : 'Exp Bal'}</th>
                </>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {/* Anchor row */}
            <tr className="bg-slate-50 font-black text-slate-900">
              <td className="py-1.5 px-1">—</td>
              <td className="py-1.5 px-1 font-mono whitespace-nowrap tabular-nums">{waterfall.anchorDate || '—'}</td>
              <td className="py-1.5 px-1">
                {reviewMode === 'UPCOMING'
                  ? (isAr ? 'الرصيد المنفذ الحالي' : 'CURRENT CLEARED BALANCE')
                  : (isAr ? 'الرصيد الافتتاحي' : 'OPENING BALANCE')}
              </td>
              <td className="py-1.5 px-1 text-center">—</td>
              {showDone && (
                <>
                  <td className="py-1.5 px-1 text-end">—</td>
                  <td className="py-1.5 px-1 text-end">—</td>
                  <td dir="ltr" className="py-1.5 px-1 text-end font-mono tabular-nums">{formatMoney(waterfall.anchorBalance)}</td>
                </>
              )}
              {showUpcoming && (
                <>
                  <td className="py-1.5 px-1 text-end">—</td>
                  <td className="py-1.5 px-1 text-end">—</td>
                  <td dir="ltr" className="py-1.5 px-1 text-end font-mono tabular-nums">{formatMoney(waterfall.anchorBalance)}</td>
                  <td className="py-1.5 px-1 text-end">—</td>
                  <td className="py-1.5 px-1 text-end">—</td>
                  <td dir="ltr" className="py-1.5 px-1 text-end font-mono tabular-nums">{formatMoney(waterfall.anchorBalance)}</td>
                </>
              )}
            </tr>

            {rows.length === 0 ? (
              <tr>
                <td colSpan={totalCols} className="py-6 text-center text-slate-400 font-bold">
                  {isAr ? 'لا توجد حركات في هذا النطاق.' : 'No transactions in this range.'}
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.tx.id} className={r.isShortfall ? 'bg-rose-50/70' : ''}>
                  <td className="py-1.5 px-1 font-mono text-[8px] font-normal text-slate-500 break-all align-top">
                    {r.tx.id}
                  </td>
                  <td className="py-1.5 px-1 font-mono whitespace-nowrap tabular-nums align-top">
                    {r.effDate || '—'}
                  </td>
                  <td className="py-1.5 px-1 align-top">
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span dir="auto" className="font-medium text-slate-800 break-words leading-snug">
                        {r.tx.description || r.tx.partnerName || '—'}
                      </span>
                      {r.isShortfall && (
                        <span
                          dir="ltr"
                          className="self-start inline-block px-1.5 py-0.2 rounded bg-rose-100 text-rose-800 border border-rose-300 text-[7.5px] font-mono font-black tabular-nums"
                        >
                          -{formatMoney(r.deficitAmount)}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-1.5 px-1 text-center align-top">
                    <span className="font-bold text-[8px] text-slate-700">{r.status}</span>
                  </td>
                  {showDone && (
                    <>
                      <td dir="ltr" className="py-1.5 px-1 text-end font-mono text-emerald-700 whitespace-nowrap tabular-nums align-top">
                        {r.doneDebit > 0 ? formatMoney(r.doneDebit) : ''}
                      </td>
                      <td dir="ltr" className="py-1.5 px-1 text-end font-mono text-rose-700 whitespace-nowrap tabular-nums align-top">
                        {r.doneCredit > 0 ? formatMoney(r.doneCredit) : ''}
                      </td>
                      <td dir="ltr" className="py-1.5 px-1 text-end font-mono font-black text-slate-900 bg-emerald-50/40 whitespace-nowrap tabular-nums align-top">
                        {formatMoney(r.doneBalance)}
                      </td>
                    </>
                  )}
                  {showUpcoming && (
                    <>
                      <td dir="ltr" className="py-1.5 px-1 text-end font-mono text-emerald-700 whitespace-nowrap tabular-nums align-top">
                        {r.notYetDebit > 0 ? formatMoney(r.notYetDebit) : ''}
                      </td>
                      <td dir="ltr" className="py-1.5 px-1 text-end font-mono text-rose-700 whitespace-nowrap tabular-nums align-top">
                        {r.notYetCredit > 0 ? formatMoney(r.notYetCredit) : ''}
                      </td>
                      <td
                        dir="ltr"
                        className={`py-1.5 px-1 text-end font-mono font-black bg-amber-50/40 whitespace-nowrap tabular-nums align-top ${
                          r.notYetBalance < 0 ? 'text-rose-700' : 'text-slate-900'
                        }`}
                      >
                        {formatMoney(r.notYetBalance)}
                      </td>
                      <td dir="ltr" className="py-1.5 px-1 text-end font-mono text-emerald-700 whitespace-nowrap tabular-nums align-top">
                        {r.expectedDebit > 0 ? formatMoney(r.expectedDebit) : ''}
                      </td>
                      <td dir="ltr" className="py-1.5 px-1 text-end font-mono text-rose-700 whitespace-nowrap tabular-nums align-top">
                        {r.expectedCredit > 0 ? formatMoney(r.expectedCredit) : ''}
                      </td>
                      <td
                        dir="ltr"
                        className={`py-1.5 px-1 text-end font-mono font-black bg-sky-50/40 whitespace-nowrap tabular-nums align-top ${
                          r.expectedBalance < 0 ? 'text-rose-700' : 'text-slate-900'
                        }`}
                      >
                        {formatMoney(r.expectedBalance)}
                      </td>
                    </>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>

        {/* Footer Signatures */}
        <div className="avoid-break pt-3 border-t border-slate-300 grid grid-cols-3 gap-6 text-center text-[10px]">
          <div>
            <span className="text-slate-500 block mb-6">{isAr ? 'إعداد الخزينة' : 'Prepared By'}</span>
            <div className="border-b border-dotted border-slate-400 w-3/4 mx-auto" />
          </div>
          <div>
            <span className="text-slate-500 block mb-6">{isAr ? 'المراجعة المالية' : 'Reviewed By'}</span>
            <div className="border-b border-dotted border-slate-400 w-3/4 mx-auto" />
          </div>
          <div>
            <span className="text-slate-500 block mb-6">{isAr ? 'الاعتماد' : 'Approved By'}</span>
            <div className="border-b border-dotted border-slate-400 w-3/4 mx-auto" />
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

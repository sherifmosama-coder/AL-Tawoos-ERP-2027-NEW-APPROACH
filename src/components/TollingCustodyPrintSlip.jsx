import React from 'react';
import { createPortal } from 'react-dom';
import { Printer, X, ShieldCheck } from 'lucide-react';
import { getCustodyLegalClausesAr } from '../utils/tollingHelpers';

/**
 * Printable A4 RTL Arabic Custody Delivery Note & Legal Acknowledgment:
 *   إذن تسليم وإقرار استلام خامات للتصنيع لدى الغير (عهدة أمانة)
 *
 * SECURITY / CONFIDENTIALITY:
 *   Internal FIFO cost is STRICTLY NEVER rendered on this supplier printout.
 *   Only Qty, Batch/Specs, Allowed Scrap %, and Reference Market/Replacement Value are shown.
 */
export default function TollingCustodyPrintSlip({ dispatch, companyName = 'شركة الطاووس', onClose }) {
  if (!dispatch || typeof document === 'undefined') return null;

  const qty = Number(dispatch.dispatchedQty || 0);
  const marketPrice = Number(dispatch.marketUnitPrice || 0);
  const totalMarketValue = Number(dispatch.totalMarketValue || qty * marketPrice || 0);
  const allowedScrapPct = Number(dispatch.allowedScrapPct || 0);
  const clauses = getCustodyLegalClausesAr(allowedScrapPct);

  const handlePrint = () => {
    window.print();
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="إذن تسليم وإقرار استلام خامات للتصنيع لدى الغير"
      dir="rtl"
      className="fixed inset-0 z-[140] bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto print:bg-white print:p-0 print:block"
    >
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden print:shadow-none print:rounded-none print:max-h-none">
        {/* Toolbar (hidden on print) */}
        <div className="px-5 py-3 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0 print:hidden">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-400" />
            <span className="text-sm font-black">
              إذن تسليم وإقرار استلام عهدة تصنيع لدى الغير (A4)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer transition"
            >
              <Printer className="w-4 h-4" />
              <span>طباعة / PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Sheet */}
        <div className="p-6 sm:p-8 overflow-y-auto flex-1 text-slate-900 space-y-5 print:p-4 print:overflow-visible">
          {/* Header */}
          <div className="border-b-2 border-slate-900 pb-4 flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="text-xl font-black text-slate-900">{companyName}</h1>
              <h2 className="text-base font-extrabold text-emerald-800 mt-1">
                إذن تسليم وإقرار استلام خامات للتصنيع لدى الغير (عهدة أمانة)
              </h2>
              <p className="text-xs text-slate-500 font-semibold mt-0.5">
                وثيقة عهدة ومراقبة تشغيل لدى المورد — ليست فاتورة بيع ضريبية
              </p>
            </div>
            <div className="text-xs space-y-1 bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 min-w-[210px]">
              <div className="flex justify-between gap-3">
                <span className="font-bold text-slate-600">رقم الإذن:</span>
                <span className="font-mono font-black text-slate-900">{dispatch.id}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="font-bold text-slate-600">تاريخ التسليم:</span>
                <span className="font-mono font-bold text-slate-900">{dispatch.dispatchDate || '—'}</span>
              </div>
              {dispatch.expectedReturnDate && (
                <div className="flex justify-between gap-3">
                  <span className="font-bold text-slate-600">موعد التسليم المتوقع:</span>
                  <span className="font-mono font-bold text-slate-900">{dispatch.expectedReturnDate}</span>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <span className="font-bold text-slate-600">الجهة المستلمة:</span>
                <span className="font-bold text-slate-900">{dispatch.supplierName || dispatch.supplierId}</span>
              </div>
            </div>
          </div>

          {/* Intro */}
          <p className="text-sm leading-relaxed text-slate-800">
            أقر أنا الموقع أدناه بصفتي الممثل المفوض عن <strong>{dispatch.supplierName || 'المورد'}</strong> بأني استلمت من <strong>{companyName}</strong> الخامات الموضحة في الجدول التالي على سبيل <strong>عهدة الأمانة</strong> بغرض التصنيع والتشغيل فقط لصالح الشركة وفقاً للمواصفات والشروط الواردة أدناه:
          </p>

          {/* Items Table (NO internal FIFO cost!) */}
          <div className="overflow-hidden rounded-xl border border-slate-300">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-900 text-white">
                  <th className="py-2.5 px-3 text-center border-l border-slate-700 w-10">م</th>
                  <th className="py-2.5 px-3 text-right border-l border-slate-700">بيان الخامة الاستراتيجية</th>
                  <th className="py-2.5 px-3 text-center border-l border-slate-700">رقم اللوط / التشغيلة</th>
                  <th className="py-2.5 px-3 text-center border-l border-slate-700">الكمية المسلمة</th>
                  <th className="py-2.5 px-3 text-center border-l border-slate-700">نسبة السماح</th>
                  <th className="py-2.5 px-3 text-center border-l border-slate-700">القيمة الاستبدالية المرجعية / وحدة</th>
                  <th className="py-2.5 px-3 text-center">إجمالي القيمة الاستبدالية</th>
                </tr>
              </thead>
              <tbody>
                <tr className="bg-white border-t border-slate-300">
                  <td className="py-3 px-3 text-center font-mono font-bold border-l border-slate-200">1</td>
                  <td className="py-3 px-3 text-right border-l border-slate-200">
                    <div className="font-black text-slate-900">{dispatch.itemNameAr || dispatch.itemCode}</div>
                    <div className="text-[11px] font-mono text-slate-500 mt-0.5">{dispatch.variantCode || dispatch.itemCode}</div>
                  </td>
                  <td className="py-3 px-3 text-center font-mono font-bold text-slate-700 border-l border-slate-200">
                    {dispatch.lotNumber || '—'}
                  </td>
                  <td className="py-3 px-3 text-center font-mono font-black text-slate-900 border-l border-slate-200">
                    {qty.toLocaleString()} {dispatch.unit || 'قطعة'}
                  </td>
                  <td className="py-3 px-3 text-center font-mono font-bold text-slate-800 border-l border-slate-200">
                    {allowedScrapPct}%
                  </td>
                  <td className="py-3 px-3 text-center font-mono font-bold text-slate-800 border-l border-slate-200">
                    {marketPrice > 0 ? `${marketPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م` : '—'}
                  </td>
                  <td className="py-3 px-3 text-center font-mono font-black text-emerald-900">
                    {totalMarketValue > 0 ? `${totalMarketValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م` : '—'}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {dispatch.notes && (
            <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2 text-xs text-slate-700">
              <strong>ملاحظات إضافية: </strong>
              {dispatch.notes}
            </div>
          )}

          {/* 4 Egyptian Legal Clauses */}
          <div className="rounded-xl border border-slate-300 bg-slate-50/70 p-4 space-y-2.5">
            <h3 className="text-sm font-black text-slate-900 border-b border-slate-300 pb-1.5">
              الشروط والأحكام القانونية لإقرار استلام العهدة (وفق أحكام القانون المصري)
            </h3>
            <div className="space-y-2 text-xs leading-relaxed text-slate-800">
              {clauses.map((c) => (
                <div key={c.num} className="flex items-start gap-2">
                  <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-slate-900 text-white text-[10px] font-black shrink-0 mt-0.5">
                    {c.num}
                  </span>
                  <p>
                    <strong className="text-slate-900">{c.title}: </strong>
                    {c.body}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Signature & Stamp Block */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 break-inside-avoid">
            <div className="rounded-xl border border-slate-300 p-4 space-y-3 bg-white">
              <h4 className="text-xs font-black text-slate-900 border-b border-slate-200 pb-1">
                الطرف الأول — المسلم ({companyName})
              </h4>
              <div className="text-xs space-y-2 text-slate-700">
                <div><strong>الاسم:</strong> {dispatch.createdBy || '....................................'}</div>
                <div><strong>الصفة / أمين المخزن:</strong> ....................................</div>
                <div><strong>التوقيع:</strong> ....................................</div>
                <div><strong>التاريخ:</strong> {dispatch.dispatchDate || '.... / .... / 202'}</div>
              </div>
            </div>

            <div className="rounded-xl border-2 border-slate-800 p-4 space-y-2.5 bg-slate-50/50">
              <h4 className="text-xs font-black text-slate-900 border-b border-slate-300 pb-1">
                الطرف الثاني — المقر بالاستلام ({dispatch.supplierName || 'المورد'})
              </h4>
              <div className="text-xs space-y-2 text-slate-800">
                <div><strong>الاسم الكامل:</strong> .................................................</div>
                <div><strong>رقم البطاقة / الرقم القومي:</strong> ..................................</div>
                <div><strong>التوقيع:</strong> .................................................</div>
                <div><strong>ختم المنشأة:</strong> ..............................................</div>
              </div>
            </div>
          </div>

          <p className="text-[10px] text-center text-slate-400 pt-1">
            يُحرر هذا الإذن من نسختين، تُحفظ نسخة موقعة ومختومة لدى إدارة المخازن بشركة الطاووس وتُرفع نسخة مصورة منها إلكترونياً على النظام.
          </p>
        </div>
      </div>
    </div>,
    document.body
  );
}

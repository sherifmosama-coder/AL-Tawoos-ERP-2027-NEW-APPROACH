import React from 'react';
import { Banknote, CheckCircle2, Clock } from 'lucide-react';

/**
 * Independent financial payment status pill (`unpaid` | `partially_paid` | `paid`).
 * Intentionally decoupled from operational `fulfillmentStatus` (`delivered`).
 */
export default function PaymentStatusBadge({
  paymentStatus = '',
  paidAmount = 0,
  remainingAmount = 0,
  totalAmount = 0,
  showUnpaid = false,
  isAr = true,
}) {
  const status = String(paymentStatus || '').toLowerCase();
  const paid = Math.round((Number(paidAmount) || 0) * 100) / 100;
  const rem = Math.round((Number(remainingAmount) || 0) * 100) / 100;
  const total = Math.round((Number(totalAmount) || 0) * 100) / 100;

  const isPaid = status === 'paid';
  const isPartial = status === 'partially_paid' || (!isPaid && paid > 0.01);

  if (!isPaid && !isPartial && !showUnpaid) return null;

  const tooltip = isAr
    ? `المدفوع: ${paid.toLocaleString(undefined, { minimumFractionDigits: 2 })} ج.م | المتبقي: ${rem.toLocaleString(undefined, { minimumFractionDigits: 2 })} ج.م${total > 0 ? ` من ${total.toLocaleString(undefined, { minimumFractionDigits: 2 })}` : ''}`
    : `Paid: ${paid.toLocaleString(undefined, { minimumFractionDigits: 2 })} EGP | Remaining: ${rem.toLocaleString(undefined, { minimumFractionDigits: 2 })} EGP${total > 0 ? ` of ${total.toLocaleString(undefined, { minimumFractionDigits: 2 })}` : ''}`;

  if (isPaid) {
    return (
      <span
        title={tooltip}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-black shadow-2xs"
      >
        <CheckCircle2 className="w-2.5 h-2.5 text-indigo-600 shrink-0" />
        <span>{isAr ? 'مدفوع ✓' : 'Paid ✓'}</span>
      </span>
    );
  }

  if (isPartial) {
    return (
      <span
        title={tooltip}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-cyan-50 text-cyan-800 border border-cyan-200 text-[10px] font-black shadow-2xs"
      >
        <Banknote className="w-2.5 h-2.5 text-cyan-600 shrink-0" />
        <span>
          {isAr
            ? `سداد جزئي (${paid.toLocaleString()})`
            : `Partial (${paid.toLocaleString()})`}
        </span>
      </span>
    );
  }

  return (
    <span
      title={tooltip}
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-bold"
    >
      <Clock className="w-2.5 h-2.5 text-slate-400 shrink-0" />
      <span>{isAr ? 'غير مسدد' : 'Unpaid'}</span>
    </span>
  );
}

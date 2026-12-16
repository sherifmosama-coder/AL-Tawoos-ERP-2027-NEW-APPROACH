import React from 'react';
import { CalendarCheck, Clock, Globe } from 'lucide-react';
import {
  resolveOnlineBookingChipState,
  resolveDeliverySlotChipState,
} from '../../utils/clientWorkflowHelpers';

/**
 * Compact workflow status chips displayed on Sales Orders and Loading Plan cards:
 * - Online Turn Booking: either "not yet" or "Booking # ####"
 * - Delivery Appointment Slot: `<CalendarCheck />` + short time format (or Pending Requested slot)
 */
export default function OrderWorkflowChips({
  order = {},
  client = null,
  isAr = true,
  onClickBooking = null,
  onClickSlot = null,
  compact = false,
}) {
  if (!order || ['admin', 'collection'].includes(order.orderType)) return null;

  const booking = resolveOnlineBookingChipState(order, client, isAr);
  const slot = resolveDeliverySlotChipState(order, client, isAr);

  if (!booking && !slot) return null;

  const textSize = compact ? 'text-[9.5px] px-1.5 py-0.5' : 'text-[10px] px-2 py-0.5';

  return (
    <div className="flex flex-wrap items-center gap-1">
      {booking && (() => {
        const cls = booking.isBooked
          ? 'bg-sky-50 text-sky-900 border-sky-300'
          : 'bg-amber-50/80 text-amber-800 border-amber-300 border-dashed';
        const title = booking.isBooked
          ? isAr
            ? `تم حجز الدور أونلاين — رقم الحجز: ${booking.bookingRef}`
            : `Online turn booked — Booking # ${booking.bookingRef}`
          : isAr
            ? 'يتطلب حجز دور أونلاين على نافذة العميل — لم يتم الحجز بعد'
            : 'Online portal booking required — not yet booked';

        if (typeof onClickBooking === 'function') {
          return (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClickBooking(order, e);
              }}
              className={`inline-flex items-center gap-1 rounded-full font-extrabold border shadow-2xs hover:opacity-85 transition cursor-pointer ${textSize} ${cls}`}
              title={title}
            >
              <Globe className="w-2.5 h-2.5 shrink-0" />
              <span className="font-mono">{booking.label}</span>
            </button>
          );
        }

        return (
          <span
            className={`inline-flex items-center gap-1 rounded-full font-extrabold border ${textSize} ${cls}`}
            title={title}
          >
            <Globe className="w-2.5 h-2.5 shrink-0" />
            <span className="font-mono">{booking.label}</span>
          </span>
        );
      })()}

      {slot && (() => {
        const isConfirmed = slot.status === 'confirmed';
        const cls = isConfirmed
          ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
          : 'bg-amber-50 text-amber-800 border-amber-300 border-dashed';
        const title = isConfirmed
          ? isAr
            ? `موعد التسليم المعتمد: ${slot.confirmedDate}${slot.shortTime ? ` الساعة ${slot.shortTime}` : ''}`
            : `Confirmed delivery slot: ${slot.confirmedDate}${slot.shortTime ? ` at ${slot.shortTime}` : ''}`
          : isAr
            ? `بانتظار تأكيد موعد التسليم${slot.requestedDate ? ` (المطلوب: ${slot.requestedDate}${slot.requestedTime ? ` ${slot.requestedTime}` : ''})` : ''}`
            : `Awaiting confirmed delivery slot${slot.requestedDate ? ` (Requested: ${slot.requestedDate}${slot.requestedTime ? ` ${slot.requestedTime}` : ''})` : ''}`;

        const icon = isConfirmed ? (
          <CalendarCheck className="w-2.5 h-2.5 text-emerald-700 shrink-0" />
        ) : (
          <Clock className="w-2.5 h-2.5 text-amber-700 shrink-0" />
        );

        if (typeof onClickSlot === 'function') {
          return (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClickSlot(order, e);
              }}
              className={`inline-flex items-center gap-1 rounded-full font-extrabold border shadow-2xs hover:opacity-85 transition cursor-pointer ${textSize} ${cls}`}
              title={title}
            >
              {icon}
              <span className="font-mono">{slot.label}</span>
            </button>
          );
        }

        return (
          <span
            className={`inline-flex items-center gap-1 rounded-full font-extrabold border ${textSize} ${cls}`}
            title={title}
          >
            {icon}
            <span className="font-mono">{slot.label}</span>
          </span>
        );
      })()}
    </div>
  );
}

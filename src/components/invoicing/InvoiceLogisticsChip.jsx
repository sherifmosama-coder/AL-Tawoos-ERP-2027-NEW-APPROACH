import React, { useState, useRef, useEffect } from 'react';
import {
  Truck,
  ChevronDown,
  FileText,
  User,
  ExternalLink,
  X,
  CheckCircle2,
  Hash,
  RotateCcw,
  AlertTriangle,
} from 'lucide-react';
import TruckNameBadge from '../TruckNameBadge';
import AnchoredPortalPopover from './AnchoredPortalPopover';
import SplitDocChip from '../shared/SplitDocChip';
import QuickDocumentPreviewModal from '../shared/QuickDocumentPreviewModal';
import {
  FULFILLMENT_STATUSES,
  SALES_FULFILLMENT_STYLE_MAP,
  resolveVehicleDisplayName,
} from '../salesOrders/salesOrderConstants';
import {
  makeTripDispatchDocId,
  evaluateReturnDiscrepancySummary,
} from '../../utils/truckDispatchUtils';

/**
 * Compact Logistics Chip + Rich Popover for Sales Invoicing cards.
 * Keeps cards uncluttered by collapsing truck, trip #, driver, rep, PO,
 * fulfillment status, and dispatch slip links into one clean interactive chip.
 */
export default function InvoiceLogisticsChip({
  order = {},
  vehicleObj = null,
  dispatchDoc = null,
  poNumber = '',
  isAr = true,
}) {
  const [open, setOpen] = useState(false);
  const [quickDocPreview, setQuickDocPreview] = useState(null);
  const wrapRef = useRef(null);
  const buttonRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e) => {
      if (
        wrapRef.current &&
        !wrapRef.current.contains(e.target) &&
        !e.target?.closest?.('[data-anchored-popover="true"]')
      ) {
        setOpen(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const loNum = Number(order?.loadingOrderNumber || 0);
  const tripId =
    order?.fgWarehouseDispatchId ||
    (loNum > 0
      ? makeTripDispatchDocId(order.loadingDate || order.invoiceDate, loNum)
      : '');
  const isDispatched = Boolean(
    order?.fgWarehouseDispatched || dispatchDoc?.latestDispatchDocNumber
  );
  const ffObj =
    FULFILLMENT_STATUSES.find((f) => f.id === (order?.fulfillmentStatus || 'not_yet')) ||
    FULFILLMENT_STATUSES[0];
  const ffStyle =
    SALES_FULFILLMENT_STYLE_MAP[ffObj.id] || SALES_FULFILLMENT_STYLE_MAP.not_yet;
  const vehicleDisplayName = resolveVehicleDisplayName(
    vehicleObj,
    order?.assignedVehicleName
  );
  const plateNumber = String(
    vehicleObj?.plateNumber || order?.assignedVehiclePlate || ''
  ).trim();
  const returnDisc = evaluateReturnDiscrepancySummary(dispatchDoc);
  const hasReturnDiscrepancy = Boolean(returnDisc?.hasDiscrepancy);
  const hasReturnDoc = Boolean(
    dispatchDoc?.latestReturnDocNumber ||
      dispatchDoc?.whReturnConfirmedAt ||
      dispatchDoc?.accountantReturnSubmittedAt ||
      (dispatchDoc?.returnHandshakeStatus && dispatchDoc.returnHandshakeStatus !== 'none')
  );
  const returnChipLabel = hasReturnDiscrepancy
    ? dispatchDoc?.latestReturnDocNumber
      ? `${dispatchDoc.latestReturnDocNumber} (${isAr ? 'فرق' : 'Var'})`
      : (isAr ? 'فرق مرتجع' : 'Ret Variance')
    : dispatchDoc?.latestReturnDocNumber
    ? `${dispatchDoc.latestReturnDocNumber}${
        dispatchDoc?.returnHandshakeStatus === 'reconciled' ? ' ✓' : ''
      }`
    : hasReturnDoc
    ? dispatchDoc?.returnHandshakeStatus === 'reconciled'
      ? (isAr ? 'مرتجع ✓' : 'Ret ✓')
      : (isAr ? 'إذن المرتجع' : 'Return Doc')
    : '';
  const returnChipClass = hasReturnDiscrepancy
    ? 'bg-rose-100 text-rose-900 border-rose-400 animate-pulse'
    : dispatchDoc?.returnHandshakeStatus === 'reconciled'
    ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
    : dispatchDoc?.returnHandshakeStatus === 'pending_accounting_confirm'
    ? 'bg-indigo-50 text-indigo-900 border-indigo-300'
    : 'bg-sky-50 text-sky-900 border-sky-300';

  const openDispatchPreview = () => {
    setOpen(false);
    setQuickDocPreview({
      kind: 'dispatch',
      tripId,
      dispatchDoc,
      orderId: order?.id,
      docNumber: dispatchDoc?.latestDispatchDocNumber || '',
      routeHash: tripId
        ? `#truck_dispatch?module=sales&tripId=${encodeURIComponent(tripId)}`
        : '#truck_dispatch',
    });
  };

  const openReturnPreview = () => {
    setOpen(false);
    setQuickDocPreview({
      kind: 'return',
      tripId,
      dispatchDoc,
      orderId: order?.id,
      docNumber: dispatchDoc?.latestReturnDocNumber || '',
      routeHash: tripId
        ? `#truck_dispatch?module=sales&tripId=${encodeURIComponent(tripId)}&openReturn=1`
        : '#truck_dispatch',
    });
  };

  return (
    <div ref={wrapRef} className="relative inline-flex flex-wrap items-center gap-1">
      <button
        ref={buttonRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border text-[11px] font-bold transition cursor-pointer ${
          open
            ? 'bg-indigo-100 text-indigo-950 border-indigo-400 ring-2 ring-indigo-500/20'
            : hasReturnDiscrepancy
              ? 'bg-rose-50 hover:bg-rose-100 text-rose-900 border-rose-300'
              : isDispatched
                ? 'bg-emerald-50/80 hover:bg-emerald-100 text-emerald-900 border-emerald-200'
                : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
        }`}
        title={isAr ? 'عرض تفاصيل التوزيع والشحن' : 'View distribution & logistics details'}
      >
        <Truck className="w-3 h-3 shrink-0 rtl:-scale-x-100" />
        <span>
          {loNum > 0
            ? isAr
              ? `تحميل #${loNum}`
              : `Trip #${loNum}`
            : isAr
              ? 'الشحن والتوزيع'
              : 'Logistics'}
        </span>
        {isDispatched && !hasReturnDiscrepancy && (
          <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
        )}
        {hasReturnDiscrepancy && (
          <AlertTriangle className="w-3 h-3 text-rose-600 shrink-0 animate-pulse" />
        )}
        <ChevronDown className={`w-3 h-3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {isDispatched && (dispatchDoc?.latestDispatchDocNumber || tripId) && (
        <SplitDocChip
          icon={FileText}
          label={
            dispatchDoc?.latestDispatchDocNumber ||
            (isAr ? 'صرف ✓' : 'Disp ✓')
          }
          className="bg-teal-50 text-teal-900 border-teal-300 text-[9.5px]"
          openDocTitle={isAr ? 'فتح إذن الصرف المُنشأ' : 'Open generated Dispatch Doc'}
          navigateTitle={isAr ? 'الانتقال إلى تبويب صرف الشاحنات' : 'Go to Truck Dispatch tab'}
          onOpenDoc={openDispatchPreview}
          onNavigateTab={
            tripId
              ? () => {
                  window.location.hash = `#truck_dispatch?module=sales&tripId=${encodeURIComponent(tripId)}`;
                }
              : null
          }
        />
      )}

      {(hasReturnDiscrepancy || hasReturnDoc) && (
        <SplitDocChip
          icon={hasReturnDiscrepancy ? AlertTriangle : RotateCcw}
          label={returnChipLabel}
          className={`${returnChipClass} text-[9.5px]`}
          openDocTitle={
            hasReturnDiscrepancy
              ? (isAr ? 'عرض مستند فحص فرق المرتجع' : 'Open Return Discrepancy Doc')
              : (isAr ? 'فتح إذن المرتجع المُنشأ' : 'Open generated Return Doc')
          }
          navigateTitle={
            isAr
              ? 'الانتقال إلى فحص المرتجع بتبويب صرف الشاحنات'
              : 'Go to Return Inspection in Truck Dispatch'
          }
          onOpenDoc={openReturnPreview}
          onNavigateTab={
            tripId
              ? () => {
                  window.location.hash = `#truck_dispatch?module=sales&tripId=${encodeURIComponent(tripId)}&openReturn=1`;
                }
              : null
          }
        />
      )}

      <AnchoredPortalPopover
        isOpen={open}
        anchorRef={buttonRef}
        preferredAlign="auto"
        preferredSide="bottom"
        dir={isAr ? 'rtl' : 'ltr'}
        zIndexClass="z-[95]"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-72 max-w-[92vw] bg-white rounded-2xl border border-slate-200 shadow-2xl p-3 space-y-2.5 text-xs"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <span className="font-black text-slate-900 flex items-center gap-1.5">
              <Truck className="w-3.5 h-3.5 text-indigo-600 rtl:-scale-x-100" />
              <span>{isAr ? 'تفاصيل التوزيع والتشغيل' : 'Logistics & Dispatch'}</span>
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 font-semibold">
                {isAr ? 'حالة التنفيذ:' : 'Fulfillment:'}
              </span>
              <span
                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${ffStyle.badgeClasses}`}
              >
                {isAr ? ffObj.labelAr : ffObj.labelEn}
              </span>
            </div>

            {loNum > 0 && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 font-semibold">
                  {isAr ? 'رقم التحميل:' : 'Trip #:'}
                </span>
                <span className="font-mono font-black text-slate-900">
                  {isAr ? `تحميل #${loNum}` : `Trip #${loNum}`}
                </span>
              </div>
            )}

            {(vehicleObj || order?.assignedVehicleName) && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 font-semibold">
                  {isAr ? 'الشاحنة:' : 'Truck:'}
                </span>
                <TruckNameBadge
                  vehicle={vehicleObj}
                  name={vehicleDisplayName}
                  plate={plateNumber}
                  isAr={isAr}
                  className="text-[11px]"
                />
              </div>
            )}

            {order?.assignedDriverName && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 font-semibold">
                  {isAr ? 'السائق:' : 'Driver:'}
                </span>
                <span className="font-bold text-slate-800">{order.assignedDriverName}</span>
              </div>
            )}

            {order?.salesRep && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 font-semibold">
                  {isAr ? 'مندوب المبيعات:' : 'Sales Rep:'}
                </span>
                <span className="font-bold text-slate-800 flex items-center gap-1">
                  <User className="w-3 h-3 text-slate-400" />
                  <span>{order.salesRep}</span>
                </span>
              </div>
            )}

            {order?.loadingDate && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 font-semibold">
                  {isAr ? 'تاريخ التحميل:' : 'Loading Date:'}
                </span>
                <span className="font-mono font-bold text-slate-800">{order.loadingDate}</span>
              </div>
            )}

            {(poNumber || order?.poTawoos || order?.poPrivateLabel) && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 font-semibold">PO #:</span>
                <span className="font-mono font-bold text-slate-800">
                  {poNumber || order.poTawoos || order.poPrivateLabel}
                </span>
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 font-semibold">
                {isAr ? 'إذن الصرف المخزني:' : 'Dispatch Doc:'}
              </span>
              {isDispatched ? (
                <SplitDocChip
                  icon={CheckCircle2}
                  label={
                    dispatchDoc?.latestDispatchDocNumber ||
                    (isAr ? 'إذن الصرف ✓' : 'Dispatch Doc ✓')
                  }
                  className="bg-emerald-50 text-emerald-800 border-emerald-200 text-[10px]"
                  openDocTitle={isAr ? 'فتح إذن الصرف المُنشأ' : 'Open generated Dispatch Doc'}
                  navigateTitle={isAr ? 'الانتقال إلى تبويب صرف الشاحنات' : 'Go to Truck Dispatch tab'}
                  onOpenDoc={openDispatchPreview}
                  onNavigateTab={
                    tripId
                      ? () => {
                          setOpen(false);
                          window.location.hash = `#truck_dispatch?module=sales&tripId=${encodeURIComponent(tripId)}`;
                        }
                      : null
                  }
                />
              ) : (
                <span className="text-slate-400 font-semibold">
                  {isAr ? 'لم يُصرف بعد' : 'Not Dispatched'}
                </span>
              )}
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 font-semibold">
                {isAr ? 'إذن المرتجع:' : 'Return Doc:'}
              </span>
              {(hasReturnDiscrepancy || hasReturnDoc) ? (
                <SplitDocChip
                  icon={hasReturnDiscrepancy ? AlertTriangle : RotateCcw}
                  label={returnChipLabel}
                  className={`${returnChipClass} text-[10px]`}
                  openDocTitle={
                    hasReturnDiscrepancy
                      ? (isAr ? 'عرض مستند فحص فرق المرتجع' : 'Open Return Discrepancy Doc')
                      : (isAr ? 'فتح إذن المرتجع المُنشأ' : 'Open generated Return Doc')
                  }
                  navigateTitle={
                    isAr
                      ? 'الانتقال إلى فحص المرتجع بتبويب صرف الشاحنات'
                      : 'Go to Return Inspection in Truck Dispatch'
                  }
                  onOpenDoc={openReturnPreview}
                  onNavigateTab={
                    tripId
                      ? () => {
                          setOpen(false);
                          window.location.hash = `#truck_dispatch?module=sales&tripId=${encodeURIComponent(tripId)}&openReturn=1`;
                        }
                      : null
                  }
                />
              ) : (
                <span className="text-slate-400 font-semibold">
                  {isAr ? 'لا يوجد مرتجع' : 'No Return'}
                </span>
              )}
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
            {order?.id && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  window.location.hash = `#sales_orders?module=sales&orderId=${encodeURIComponent(order.id)}`;
                }}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-[10.5px] cursor-pointer"
              >
                <Hash className="w-3 h-3" />
                <span>{isAr ? 'فتح الطلب' : 'Open Order'}</span>
              </button>
            )}
            {tripId && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  window.location.hash = `#truck_dispatch?module=sales&tripId=${encodeURIComponent(tripId)}`;
                }}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-900 border border-teal-200 font-bold text-[10.5px] cursor-pointer"
              >
                <FileText className="w-3 h-3" />
                <span>{isAr ? 'الصرف / الرحلة' : 'Trip Dispatch'}</span>
                <ExternalLink className="w-2.5 h-2.5" />
              </button>
            )}
          </div>
        </div>
      </AnchoredPortalPopover>

      <QuickDocumentPreviewModal
        previewState={quickDocPreview}
        onClose={() => setQuickDocPreview(null)}
        isAr={isAr}
      />
    </div>
  );
}

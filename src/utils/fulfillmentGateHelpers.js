/**
 * Pure Fulfillment Status Gate Evaluation Helpers
 * Enforces that supply orders cannot pass 'prepare' ('Preparing') until
 * BOTH a confirmed Truck Dispatch Document AND required Sales Invoice(s)/DN(s) exist.
 */

import { evaluateOrderInvoicingStatus, extractDocsFromOrderInvoicing } from './salesInvoicingEngine.js';
import { makeTripDispatchDocId } from './truckDispatchUtils.js';

export const ORDER_TYPES_BYPASSING_DISPATCH_AND_INVOICE_GATE = new Set([
  'admin',
  'collection',
  'return_deduct',
  'return_no_deduct',
  'invoice_only_with_tax',
  'invoice_only_no_tax',
]);

export const CONFIRMED_DISPATCH_STATUSES = new Set([
  'loaded',
  'dispatched',
  'delivered',
  'returned',
]);

export function evaluateOrderAdvanceGate(
  order,
  { truckDispatchesMap = {}, invoicesByOrderId = {}, productsMap = {}, splitContext = {} } = {}
) {
  if (!order || order.isSplitParent) {
    return {
      canAdvance: true,
      bypassed: true,
      missingDispatch: false,
      missingInvoice: false,
      reasonAr: '',
      reasonEn: '',
    };
  }

  const orderType = String(order.orderType || 'supply').trim();
  if (ORDER_TYPES_BYPASSING_DISPATCH_AND_INVOICE_GATE.has(orderType)) {
    return {
      canAdvance: true,
      bypassed: true,
      missingDispatch: false,
      missingInvoice: false,
      reasonAr: '',
      reasonEn: '',
    };
  }

  // 1. Dispatch Document Check
  const loNum = Number(order.loadingOrderNumber || 0);
  const resolvedTripId =
    order.fgWarehouseDispatchId ||
    (loNum > 0
      ? makeTripDispatchDocId(
          String(order.loadingDate || order.invoiceDate || '').slice(0, 10),
          loNum
        )
      : '');

  const dispatchDoc = resolvedTripId ? truckDispatchesMap[resolvedTripId] : null;
  const dispatchStatus = String(dispatchDoc?.dispatchStatus || '').toLowerCase();
  const hasConfirmedDispatch = Boolean(
    order.fgWarehouseDispatched === true ||
      (dispatchDoc && CONFIRMED_DISPATCH_STATUSES.has(dispatchStatus))
  );
  const missingDispatch = !hasConfirmedDispatch;

  // 2. Invoice / Delivery Note Check
  const parentOrder =
    order.splitParentId && splitContext?.ordersById
      ? splitContext.ordersById[order.splitParentId]
      : null;
  const isMergedChild = Boolean(
    order.splitParentId &&
      (String(parentOrder?.invoiceSplitMode || order.invoiceSplitMode || '').toLowerCase() === 'merged_on_parent' ||
        String(order.billingScope || '').toLowerCase() === 'covered_by_parent_invoice')
  );
  const billingOrder = isMergedChild && parentOrder ? parentOrder : order;

  const rawOrderDocs = Array.isArray(invoicesByOrderId[billingOrder.id])
    ? invoicesByOrderId[billingOrder.id]
    : [];
  const orderInvoices =
    rawOrderDocs.length > 0 ? rawOrderDocs : extractDocsFromOrderInvoicing(billingOrder);
  const invEval = evaluateOrderInvoicingStatus(billingOrder, productsMap, orderInvoices, splitContext);
  const reqDocTypes = Array.isArray(invEval.needs?.requiredDocTypes)
    ? invEval.needs.requiredDocTypes
    : [];
  const hasRequiredSlots = Boolean(invEval.needs?.eligible) && reqDocTypes.length > 0;
  const hasIssuedAll =
    !hasRequiredSlots ||
    (invEval.status === 'invoiced' &&
      (invEval.missingDocs?.length || 0) === 0 &&
      (invEval.revisionDocTypes?.length || 0) === 0);
  const missingInvoice = hasRequiredSlots && !hasIssuedAll;

  const missingPartsAr = [];
  const missingPartsEn = [];
  if (missingDispatch) {
    missingPartsAr.push('إذن صرف الشاحنة (مخزن التام)');
    missingPartsEn.push('Confirmed Truck Dispatch Document');
  }
  if (missingInvoice) {
    missingPartsAr.push(
      invEval.revisionDocTypes?.length > 0
        ? 'تحديث/إعادة إصدار الفاتورة أو إذن التسليم'
        : 'إصدار الفاتورة الضريبية / إذن التسليم'
    );
    missingPartsEn.push(
      invEval.revisionDocTypes?.length > 0
        ? 'Revised Invoice / Delivery Note'
        : 'Issued Tax Invoice / Delivery Note'
    );
  }

  const reasonAr =
    missingPartsAr.length > 0
      ? `لا يمكن تخطي مرحلة "جاري التجهيز" قبل استكمال: ${missingPartsAr.join(' و ')}.`
      : '';
  const reasonEn =
    missingPartsEn.length > 0
      ? `Cannot advance past Preparing until: ${missingPartsEn.join(' AND ')}.`
      : '';

  return {
    canAdvance: !missingDispatch && !missingInvoice,
    bypassed: false,
    missingDispatch,
    missingInvoice,
    missingRevision: Boolean(invEval.revisionDocTypes?.length > 0),
    reasonAr,
    reasonEn,
  };
}

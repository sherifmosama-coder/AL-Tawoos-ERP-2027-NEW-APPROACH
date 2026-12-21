/**
 * Firestore adapter for anti-spam multi-level low-stock alerts.
 * Diffs live evaluation against `system_config/stock_alert_states` so:
 *  - Alerts fire ONCE when an item/variation/warehouse crosses down into a worse level.
 *  - Queued Actions Required auto-resolve when stock recovers above the threshold.
 *  - Company-wide alerts link to `#purchase_orders` (purchasing workflow).
 *  - Warehouse override alerts link to `#transfers` with pre-filled destination & qty.
 */

import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';
import {
  LOW_STOCK_LEVELS,
  computeLowStockTransitions,
} from './lowStockThresholds';
import {
  createActionRequired,
  completeActionRequired,
  createNotification,
} from './notificationEngine';

const ALERT_STATE_DOC = ['system_config', 'stock_alert_states'];

function makeActionId(alertKey) {
  return `low_stock_${String(alertKey).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

export async function syncLowStockAlertsToFirestore(evaluation, { triggeredBy = null } = {}) {
  if (!evaluation) return { triggered: 0, resolved: 0 };

  const stateRef = doc(db, ALERT_STATE_DOC[0], ALERT_STATE_DOC[1]);
  const stateSnap = await getDoc(stateRef);
  const prevStateMap = stateSnap.exists() ? (stateSnap.data()?.states || {}) : {};

  const { toTrigger, toResolve, nextStateMap } = computeLowStockTransitions(
    evaluation,
    prevStateMap
  );

  // Resolve recovered alerts first
  for (const item of toResolve) {
    const actionId = item.prevEntry?.actionId || makeActionId(item.alertKey);
    try {
      await completeActionRequired(actionId, triggeredBy?.id || 'system');
    } catch (err) {
      console.debug('Low-stock auto-resolve notice:', err);
    }
  }

  // Trigger newly worsened alerts
  for (const alert of toTrigger) {
    const meta = LOW_STOCK_LEVELS[alert.severity] || LOW_STOCK_LEVELS.reorder;
    const actionId = makeActionId(alert.alertKey);

    if (alert.isWarehouseAlert) {
      const targetUrl = `#transfers?module=materials&prefillDestWh=${encodeURIComponent(
        alert.warehouseId
      )}&prefillItem=${encodeURIComponent(alert.itemCode)}&prefillQty=${encodeURIComponent(
        String(alert.suggestedTransferQty || 0)
      )}`;

      try {
        await createActionRequired({
          id: actionId,
          eventKey: 'warehouse_replenishment_needed',
          type: 'warehouse_replenishment_needed',
          targetModule: 'purchases',
          targetTab: 'transfers',
          referenceId: alert.itemCode,
          highlightId: alert.itemCode,
          deepLinkUrl: targetUrl,
          titleAr: `طلب تعزيز مخزن (${alert.warehouseNameAr}): ${alert.itemNameAr}`,
          titleEn: `Warehouse Replenishment (${alert.warehouseNameEn}): ${alert.itemNameEn}`,
          descriptionAr: `المستوى: ${meta.labelAr} — الرصيد المتاح: ${alert.currentQty.toLocaleString()} ${alert.smallUnit} | الكمية المقترحة للتحويل: ${alert.suggestedTransferQty.toLocaleString()} ${alert.smallUnit}`,
          descriptionEn: `Level: ${meta.labelEn} — On hand: ${alert.currentQty.toLocaleString()} ${alert.smallUnit} | Suggested transfer: ${alert.suggestedTransferQty.toLocaleString()} ${alert.smallUnit}`,
          priority: alert.severity === 'critical' || alert.severity === 'out_of_stock' ? 'high' : 'normal',
          createdBy: triggeredBy?.id || 'system',
        });
        nextStateMap[alert.alertKey] = {
          ...nextStateMap[alert.alertKey],
          actionId,
        };
      } catch (err) {
        console.debug('Warehouse replenishment alert error:', err);
      }
      continue;
    }

    const eventKey = meta.eventKey || 'stock_level_reorder';
    const isNotificationOnly = alert.severity === 'watch';
    const titleAr = `${meta.labelAr}: ${alert.itemNameAr} (${alert.variantCode || alert.itemCode})`;
    const titleEn = `${meta.labelEn}: ${alert.itemNameEn} (${alert.variantCode || alert.itemCode})`;
    const descAr = `الرصيد القابل للاستخدام: ${alert.currentQty.toLocaleString()} ${alert.smallUnit}${
      alert.excludedQty > 0 ? ` (مستبعد غير صالح: ${alert.excludedQty.toLocaleString()})` : ''
    }`;
    const descEn = `Usable balance: ${alert.currentQty.toLocaleString()} ${alert.smallUnit}${
      alert.excludedQty > 0 ? ` (excluded unusable: ${alert.excludedQty.toLocaleString()})` : ''
    }`;

    try {
      if (isNotificationOnly) {
        await createNotification({
          eventKey,
          type: eventKey,
          targetModule: 'purchases',
          targetTab: 'stock',
          referenceId: alert.itemCode,
          highlightId: alert.itemCode,
          titleAr,
          titleEn,
          messageAr: descAr,
          messageEn: descEn,
        });
      } else {
        await createActionRequired({
          id: actionId,
          eventKey,
          type: eventKey,
          targetModule: 'purchases',
          targetTab: 'purchase_orders',
          referenceId: alert.itemCode,
          highlightId: alert.itemCode,
          titleAr,
          titleEn,
          descriptionAr: descAr,
          descriptionEn: descEn,
          priority: alert.severity === 'out_of_stock' || alert.severity === 'critical' ? 'high' : 'normal',
          createdBy: triggeredBy?.id || 'system',
        });
        nextStateMap[alert.alertKey] = {
          ...nextStateMap[alert.alertKey],
          actionId,
        };
      }
    } catch (err) {
      console.debug('Company-wide low-stock alert error:', err);
    }
  }

  await setDoc(
    stateRef,
    {
      states: nextStateMap,
      updatedAt: serverTimestamp(),
      updatedBy: triggeredBy?.id || 'system',
    },
    { merge: false }
  );

  return { triggered: toTrigger.length, resolved: toResolve.length };
}

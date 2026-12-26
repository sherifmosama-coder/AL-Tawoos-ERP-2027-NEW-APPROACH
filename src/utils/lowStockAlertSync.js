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
    if (item.prevEntry?.severity === 'watch' && !item.prevEntry?.actionId) {
      continue;
    }
    const actionType =
      item.prevEntry?.actionType ||
      (item.prevEntry?.isWarehouseAlert
        ? 'warehouse_replenishment_needed'
        : LOW_STOCK_LEVELS[item.prevEntry?.severity]?.eventKey || undefined);
    const docId = item.prevEntry?.docId || item.prevEntry?.actionId || makeActionId(item.alertKey);
    try {
      await completeActionRequired({
        actionType,
        docId,
        completedBy: triggeredBy?.id || 'system',
        completedByName: triggeredBy?.nameAr || triggeredBy?.name || 'System',
        resolutionNote: 'تم تعافي الرصيد فوق الحد الأدنى',
      });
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

      const eventKey = 'warehouse_replenishment_needed';
      const includeGeneralAdmins = alert.severity === 'critical' || alert.severity === 'out_of_stock';
      try {
        await createActionRequired({
          actionType: eventKey,
          docId: actionId,
          docNumber: alert.variantCode || alert.itemCode,
          title: `طلب تعزيز مخزن (${alert.warehouseNameAr}): ${alert.itemNameAr}`,
          titleEn: `Warehouse Replenishment (${alert.warehouseNameEn}): ${alert.itemNameEn}`,
          message: `المستوى: ${meta.labelAr} — الرصيد المتاح: ${alert.currentQty.toLocaleString()} ${alert.smallUnit} | الكمية المقترحة للتحويل: ${alert.suggestedTransferQty.toLocaleString()} ${alert.smallUnit}`,
          messageEn: `Level: ${meta.labelEn} — On hand: ${alert.currentQty.toLocaleString()} ${alert.smallUnit} | Suggested transfer: ${alert.suggestedTransferQty.toLocaleString()} ${alert.smallUnit}`,
          targetModule: 'purchases',
          targetTab: 'stock',
          highlightId: alert.itemCode,
          targetRoles: ['warehouse_keeper', 'storekeeper', 'purchasing_manager'],
          targetUserIds: [],
          targetDepartmentIds: [],
          includeGeneralAdmins,
          createdBy: triggeredBy?.id || 'system',
          createdByName: triggeredBy?.nameAr || triggeredBy?.name || 'System',
          metadata: {
            eventKey,
            severity: alert.severity,
            priority: includeGeneralAdmins ? 'high' : 'normal',
            isWarehouseAlert: true,
            warehouseId: alert.warehouseId,
            suggestedTransferQty: alert.suggestedTransferQty || 0,
            deepLinkUrl: targetUrl,
          },
        });
        nextStateMap[alert.alertKey] = {
          ...nextStateMap[alert.alertKey],
          actionId,
          actionType: eventKey,
          docId: actionId,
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
          type: eventKey,
          title: titleAr,
          titleEn,
          message: descAr,
          messageEn: descEn,
          targetModule: 'purchases',
          targetTab: 'stock',
          highlightId: alert.itemCode,
          docId: actionId,
          docNumber: alert.variantCode || alert.itemCode,
          targetRoles: ['purchasing_manager', 'purchasing_specialist', 'warehouse_keeper', 'storekeeper'],
          includeGeneralAdmins: false,
          createdBy: triggeredBy?.id || 'system',
          createdByName: triggeredBy?.nameAr || triggeredBy?.name || 'System',
          metadata: {
            eventKey,
            severity: alert.severity,
          },
        });
      } else {
        const includeGeneralAdmins = alert.severity === 'out_of_stock' || alert.severity === 'critical';
        await createActionRequired({
          actionType: eventKey,
          docId: actionId,
          docNumber: alert.variantCode || alert.itemCode,
          title: titleAr,
          titleEn,
          message: descAr,
          messageEn: descEn,
          targetModule: 'purchases',
          targetTab: 'stock',
          highlightId: alert.itemCode,
          targetRoles: ['purchasing_manager', 'purchasing_specialist'],
          targetUserIds: [],
          targetDepartmentIds: [],
          includeGeneralAdmins,
          createdBy: triggeredBy?.id || 'system',
          createdByName: triggeredBy?.nameAr || triggeredBy?.name || 'System',
          metadata: {
            eventKey,
            severity: alert.severity,
            priority: includeGeneralAdmins ? 'high' : 'normal',
          },
        });
        nextStateMap[alert.alertKey] = {
          ...nextStateMap[alert.alertKey],
          actionId,
          actionType: eventKey,
          docId: actionId,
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

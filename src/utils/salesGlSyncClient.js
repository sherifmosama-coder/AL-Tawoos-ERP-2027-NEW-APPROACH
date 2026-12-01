import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';

/**
 * Non-blocking client trigger for server-side Delivery GL Auto-Sync (`salesSyncOrderDeliveryGl`).
 * Operational fulfillment saves commit first; any GL sync failure logs a warning without rolling back dispatch.
 */
export async function syncOrdersDeliveryGlNonBlocking(orderIds = [], currentUser = {}) {
  const uniqueIds = Array.from(
    new Set(
      (Array.isArray(orderIds) ? orderIds : [orderIds])
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    )
  );
  if (uniqueIds.length === 0) return { synced: 0, errors: [] };

  const syncFn = httpsCallable(functions, 'salesSyncOrderDeliveryGl');
  const errors = [];
  let synced = 0;

  await Promise.all(
    uniqueIds.map(async (orderId) => {
      try {
        await syncFn({ orderId, currentUser });
        synced += 1;
      } catch (err) {
        console.warn(`Delivery GL sync warning for order ${orderId}:`, err);
        errors.push({ orderId, message: err?.message || String(err) });
      }
    })
  );

  return { synced, errors };
}

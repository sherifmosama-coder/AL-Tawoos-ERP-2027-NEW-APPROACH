/* eslint-disable no-undef */
/**
 * Unified Firebase Cloud Messaging (FCM) Service Worker for Al-Tawoos ERP.
 * Single Service Worker registered at scope `/` (replaces legacy service-worker.js & OneSignalSDKWorker.js).
 */
importScripts('https://www.gstatic.com/firebasejs/11.10.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/11.10.0/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: 'AIzaSyC7jSWh02umV06YJif-INiwvwXMriEw55U',
  authDomain: 'al-tawoos-erp.firebaseapp.com',
  projectId: 'al-tawoos-erp',
  storageBucket: 'al-tawoos-erp.firebasestorage.app',
  messagingSenderId: '590660260784',
  appId: '1:590660260784:web:157103d90b04c9940bfc75',
});

const messaging = firebase.messaging();

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function buildTargetUrl(data = {}) {
  if (data.url && typeof data.url === 'string') return data.url;
  const tab = data.targetTab || '';
  if (!tab) return '/';
  const params = new URLSearchParams();
  if (data.targetModule) params.set('module', String(data.targetModule));
  if (data.subTab) params.set('subTab', String(data.subTab));
  if (data.highlightId) params.set('highlight', String(data.highlightId));
  if (data.commentThreadId) params.set('commentThread', String(data.commentThreadId));
  const qs = params.toString();
  return qs ? `/#${tab}?${qs}` : `/#${tab}`;
}

messaging.onBackgroundMessage((payload) => {
  const data = payload?.data || {};
  const notif = payload?.notification || {};
  const title = notif.title || data.title || 'Al-Tawoos ERP';
  const body = notif.body || data.body || '';
  const targetUrl = buildTargetUrl(data);
  const tag = data.tag || data.actionId || data.commentThreadId || data.highlightId || `tawoos-${Date.now()}`;

  return self.registration.showNotification(title, {
    body,
    icon: '/logo-en.png',
    badge: '/logo-en.png',
    tag,
    renotify: true,
    dir: /[\u0600-\u06FF]/.test(title + body) ? 'rtl' : 'ltr',
    lang: /[\u0600-\u06FF]/.test(title + body) ? 'ar' : 'en',
    data: {
      ...data,
      url: targetUrl,
    },
    requireInteraction: data.priority === 'urgent' || data.priority === 'high',
  });
});

// Support foreground postMessage fallback when browsers restrict `new Notification()`
self.addEventListener('message', (event) => {
  const msg = event?.data;
  if (!msg || msg.type !== 'SHOW_NOTIFICATION') return;
  const payload = msg.payload || {};
  const title = payload.title || 'Al-Tawoos ERP';
  const options = payload.options || {};
  event.waitUntil(
    self.registration.showNotification(title, {
      icon: '/logo-en.png',
      badge: '/logo-en.png',
      ...options,
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification?.data || {};
  const targetUrl = buildTargetUrl(data);
  const absoluteUrl = new URL(targetUrl, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          client.focus();
          client.postMessage({
            type: 'NOTIFICATION_CLICK',
            url: targetUrl,
            data,
          });
          if ('navigate' in client) {
            try {
              return client.navigate(absoluteUrl);
            } catch (_) {
              return undefined;
            }
          }
          return undefined;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(absoluteUrl);
      }
      return undefined;
    })
  );
});

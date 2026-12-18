import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function useNotifications(vapidPublicKey: string | null, vapidEnabled: boolean) {
  const [permission, setPermission] = useState<NotificationPermission>(
    typeof Notification !== 'undefined' ? Notification.permission : 'default'
  );
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (typeof Notification !== 'undefined') {
      setPermission(Notification.permission);
    }
    if ('serviceWorker' in navigator && vapidEnabled) {
      navigator.serviceWorker.ready
        .then((reg) => reg.pushManager.getSubscription())
        .then((sub) => setPushSubscribed(Boolean(sub)))
        .catch(() => {});
    }
  }, [vapidEnabled]);

  const requestNotificationPermission = useCallback(async () => {
    setStatusMessage(null);
    if (typeof Notification === 'undefined') {
      setStatusMessage('هذا المتصفح لا يدعم واجهة الإشعارات.');
      return false;
    }

    const res = await Notification.requestPermission();
    setPermission(res);

    if (res !== 'granted') {
      setStatusMessage('لم يتم منح إذن الإشعارات من المتصفح.');
      return false;
    }

    // Also subscribe to Web Push via Service Worker if VAPID keys are configured on Vercel
    if (vapidEnabled && vapidPublicKey && 'serviceWorker' in navigator && 'PushManager' in window) {
      try {
        const reg = await navigator.serviceWorker.ready;
        let sub = await reg.pushManager.getSubscription();
        if (!sub) {
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) as BufferSource,
          });
        }
        const json = sub.toJSON();
        await apiFetch('/api/push/subscribe', {
          method: 'POST',
          body: JSON.stringify({
            endpoint: json.endpoint,
            keys: json.keys,
          }),
        });
        setPushSubscribed(true);
        setStatusMessage('تم تفعيل إشعارات التطبيق وإشعارات الدفع في الخلفية بنجاح.');
      } catch {
        setStatusMessage('تم تفعيل إشعارات المتصفح. تأكد من ضبط مفاتيح VAPID على Vercel لدفع الخلفية.');
      }
    } else {
      setStatusMessage('تم تفعيل إشعارات التطبيق عند انتهاء المهام.');
    }

    return true;
  }, [vapidEnabled, vapidPublicKey]);

  const testPushNotification = useCallback(async () => {
    if (!vapidEnabled || !('serviceWorker' in navigator)) {
      setStatusMessage('إشعارات الدفع في الخلفية غير مهيأة على الخادم.');
      return false;
    }
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      const json = subscription?.toJSON();
      if (!json?.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        setStatusMessage('فعّل الاشتراك في إشعارات الخلفية أولاً.');
        return false;
      }
      const result = await apiFetch<{ sent: number; configured: boolean }>('/api/push/test', {
        method: 'POST',
        body: JSON.stringify({
          pushSubscription: {
            endpoint: json.endpoint,
            keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
          },
        }),
      });
      setStatusMessage(result.sent > 0
        ? 'تم إرسال إشعار التجربة بنجاح.'
        : 'تعذر إرسال إشعار التجربة؛ راجع إعدادات VAPID واشتراك المتصفح.');
      return result.sent > 0;
    } catch {
      setStatusMessage('تعذر إرسال إشعار التجربة من الخادم.');
      return false;
    }
  }, [vapidEnabled]);

  const notifyTaskComplete = useCallback(async (title: string, body: string) => {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
      return;
    }
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.ready;
        await reg.showNotification(title, {
          body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          dir: 'rtl',
          lang: 'ar',
        });
        return;
      }
      new Notification(title, { body, icon: '/pwa-192x192.png', dir: 'rtl', lang: 'ar' });
    } catch {
      // ignore if restricted in preview iframe
    }
  }, []);

  return {
    permission,
    pushSubscribed,
    statusMessage,
    clearStatusMessage: () => setStatusMessage(null),
    requestNotificationPermission,
    notifyTaskComplete,
    testPushNotification,
  };
}

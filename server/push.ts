import * as webpush from 'web-push';
import { getVapidConfig } from './env.ts';
import { listPushSubscriptions, removePushSubscription } from './storage.ts';

let vapidInitialized = false;

function ensureVapid() {
  const cfg = getVapidConfig();
  if (!cfg.enabled) return false;
  if (!vapidInitialized) {
    webpush.setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey);
    vapidInitialized = true;
  }
  return true;
}

export async function sendPushToAll(payload: {
  title: string;
  body: string;
  url?: string;
  taskId?: string;
}) {
  if (!ensureVapid()) return { sent: 0, configured: false };
  const subs = listPushSubscriptions();
  if (subs.length === 0) return { sent: 0, configured: true };

  let sent = 0;
  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: sub.keys,
        },
        JSON.stringify(payload)
      );
      sent++;
    } catch (err: unknown) {
      const statusCode =
        typeof err === 'object' && err !== null && 'statusCode' in err
          ? Number((err as { statusCode?: number }).statusCode)
          : 0;
      if (statusCode === 404 || statusCode === 410) {
        removePushSubscription(sub.endpoint);
      }
    }
  }
  return { sent, configured: true };
}


export interface PushSubscriptionPayload {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

/**
 * A workflow carries the browser subscription needed for this task. This avoids
 * relying on process-local /tmp subscription storage on Vercel.
 */
export async function sendPushToSubscription(
  subscription: PushSubscriptionPayload | undefined,
  payload: {
    title: string;
    body: string;
    url?: string;
    taskId?: string;
  },
) {
  if (!subscription || !ensureVapid()) {
    return { sent: 0, configured: Boolean(subscription) && false };
  }

  try {
    await webpush.sendNotification(subscription, JSON.stringify(payload));
    return { sent: 1, configured: true };
  } catch (err: unknown) {
    const statusCode =
      typeof err === 'object' && err !== null && 'statusCode' in err
        ? Number((err as { statusCode?: number }).statusCode)
        : 0;
    return {
      sent: 0,
      configured: true,
      expired: statusCode === 404 || statusCode === 410,
    };
  }
}

import * as webpush from "web-push";
import type { PushNotificationPayload } from "@/features/reminders/reminder-engine";

const DEFAULT_VAPID_SUBJECT = "mailto:noreply@owncycle.brandondam.dev";

export interface StoredPushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

function getVapidConfig(): VapidConfig {
  return {
    publicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ?? "",
    privateKey: process.env.VAPID_PRIVATE_KEY?.trim() ?? "",
    subject: process.env.VAPID_SUBJECT?.trim() || DEFAULT_VAPID_SUBJECT,
  };
}

export function isWebPushConfigured(): boolean {
  const { publicKey, privateKey } = getVapidConfig();
  return publicKey.length > 0 && privateKey.length > 0;
}

export function getVapidPublicKey(): string | null {
  const { publicKey } = getVapidConfig();
  return publicKey.length > 0 ? publicKey : null;
}

/**
 * Sends one payload and reports whether the push service permanently rejected
 * the subscription (`404`/`410` -> prune) or accepted it. Never logs the
 * endpoint, keys, or payload: a failed send surfaces only as an exception.
 */
export async function sendWebPushNotification(
  subscription: StoredPushSubscription,
  payload: PushNotificationPayload,
): Promise<"sent" | "gone"> {
  const { publicKey, privateKey, subject } = getVapidConfig();
  if (publicKey.length === 0 || privateKey.length === 0) {
    throw new Error("Web Push is not configured.");
  }

  try {
    await webpush.sendNotification(
      {
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
      },
      JSON.stringify(payload),
      {
        vapidDetails: { subject, publicKey, privateKey },
        TTL: 60 * 60 * 12,
        urgency: "normal",
      },
    );
    return "sent";
  } catch (error) {
    const statusCode = (error as { statusCode?: unknown }).statusCode;
    if (statusCode === 404 || statusCode === 410) {
      return "gone";
    }
    throw error;
  }
}

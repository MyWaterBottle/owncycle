import { z } from "zod";

/** A user may register at most this many browsers/devices (ADR 0017). */
export const MAX_PUSH_SUBSCRIPTIONS_PER_USER = 10;

/** Bounded so a malformed or hostile timezone cannot bloat a row. */
const MAX_TIMEZONE_LENGTH = 64;

const HOSTNAME_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
const IPV4_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/;

export interface ReminderPreferencesDto {
  enabled: boolean;
  upcomingEnabled: boolean;
  upcomingLeadDays: number;
  lateEnabled: boolean;
  showReminderDetails: boolean;
  timezone: string;
  preferredHourLocal: number;
}

export interface ReminderDeviceDto {
  id: string;
  deviceLabel: string | null;
  createdAt: string;
}

export interface ReminderSettingsDto {
  preferences: ReminderPreferencesDto;
  devices: ReminderDeviceDto[];
  pushConfigured: boolean;
  vapidPublicKey: string | null;
}

/** Mirrors the Prisma defaults so a missing row reads as a safe opt-out. */
export const DEFAULT_REMINDER_PREFERENCES: ReminderPreferencesDto = {
  enabled: false,
  upcomingEnabled: true,
  upcomingLeadDays: 2,
  lateEnabled: true,
  showReminderDetails: false,
  timezone: "UTC",
  preferredHourLocal: 12,
};

/**
 * Rejects empty/oversized strings and anything `Intl` refuses to resolve.
 * `Intl.DateTimeFormat` is the same resolver the engine uses, so a saved zone
 * can never fail at dispatch time.
 */
export function isValidIanaTimezone(timezone: string): boolean {
  if (
    timezone.length === 0 ||
    timezone.length > MAX_TIMEZONE_LENGTH ||
    timezone.trim() !== timezone
  ) {
    return false;
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

/**
 * SSRF guard for push endpoints (ADR 0017, docs/security.md). The server later
 * POSTs to this URL, so it must be a public HTTPS host: no credentials, no
 * loopback/private/link-local literals, and no IPv6 or numeric IP at all.
 *
 * WHATWG `URL` normalizes alternate IPv4 spellings (`0x7f000001`, `2130706433`,
 * `127.1`), so testing the parsed hostname catches those bypasses too.
 */
export function isSafePushEndpoint(raw: string): boolean {
  if (raw.length === 0 || raw.length > 2048) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:") {
    return false;
  }
  if (parsed.port.length > 0) {
    return false;
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return false;
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (hostname.length === 0) {
    return false;
  }
  if (hostname.startsWith("[") || hostname.includes("]")) {
    return false;
  }
  if (IPV4_PATTERN.test(hostname)) {
    return false;
  }
  if (hostname === "localhost" || hostname.endsWith(".localhost")) {
    return false;
  }
  if (hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    return false;
  }
  if (!HOSTNAME_PATTERN.test(hostname)) {
    return false;
  }

  const labels = hostname.split(".");
  const tld = labels[labels.length - 1];
  if (labels.length < 2 || tld.length < 2 || /^\d+$/.test(tld)) {
    return false;
  }

  return true;
}

export const pushSubscriptionInputSchema = z
  .object({
    endpoint: z
      .string()
      .min(1)
      .max(2048)
      .refine(isSafePushEndpoint, "Invalid or unsafe push endpoint"),
    keys: z
      .object({
        p256dh: z.string().regex(/^[A-Za-z0-9_-]{16,200}$/),
        auth: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/),
      })
      .strict(),
    deviceLabel: z.string().trim().max(60).optional(),
  })
  .strict();

export const deletePushSubscriptionSchema = z.union([
  z.object({ endpoint: z.string().min(1).max(2048) }).strict(),
  z.object({ id: z.uuid() }).strict(),
]);

export const updateReminderPreferencesSchema = z
  .object({
    enabled: z.boolean().optional(),
    upcomingEnabled: z.boolean().optional(),
    upcomingLeadDays: z.number().int().min(1).max(5).optional(),
    lateEnabled: z.boolean().optional(),
    showReminderDetails: z.boolean().optional(),
    timezone: z
      .string()
      .refine(isValidIanaTimezone, "Invalid IANA timezone")
      .optional(),
    preferredHourLocal: z.number().int().min(0).max(23).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (Object.keys(value).length === 0) {
      ctx.addIssue({
        code: "custom",
        message: "At least one reminder preference must be provided",
      });
    }
  });

/** The test-push route takes no fields; strictness blocks accidental payloads. */
export const emptyReminderBodySchema = z.object({}).strict();

export type PushSubscriptionInput = z.infer<
  typeof pushSubscriptionInputSchema
>;
export type DeletePushSubscriptionInput = z.infer<
  typeof deletePushSubscriptionSchema
>;
export type UpdateReminderPreferencesInput = z.infer<
  typeof updateReminderPreferencesSchema
>;

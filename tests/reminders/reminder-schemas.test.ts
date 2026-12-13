import { describe, expect, it } from "vitest";
import {
  MAX_PUSH_SUBSCRIPTIONS_PER_USER,
  deletePushSubscriptionSchema,
  isValidIanaTimezone,
  isSafePushEndpoint,
  pushSubscriptionInputSchema,
  updateReminderPreferencesSchema,
} from "@/features/reminders/reminder-schemas";

const VALID_KEYS = {
  p256dh: "B".repeat(87),
  auth: "A".repeat(22),
};

const VALID_ENDPOINTS = [
  "https://fcm.googleapis.com/fcm/send/abc123",
  "https://web.push.apple.com/QGx0abcDEF",
  "https://updates.push.services.mozilla.com/wpush/v2/abc123",
  "https://push.example.com:443/endpoint",
  "https://FCM.GOOGLEAPIS.COM/fcm/send/abc123",
  "https://fcm.googleapis.com./fcm/send/abc123",
  "https://xn--r8jz45g.jp/push",
];

const BLOCKED_ENDPOINTS = [
  "http://fcm.googleapis.com/fcm/send/abc123",
  "https://localhost/push",
  "https://127.0.0.1/push",
  "https://127.1/push",
  "https://10.0.0.1/push",
  "https://172.16.0.1/push",
  "https://192.168.1.1/push",
  "https://169.254.169.254/latest/meta-data",
  "https://0.0.0.0/push",
  "https://[::1]/push",
  "https://[2001:db8::1]/push",
  "https://sub.localhost/push",
  "https://router.local/push",
  "https://metadata.internal/push",
  "https://push.example.com:8443/endpoint",
  "https://user:pass@fcm.googleapis.com/push",
  "https://2130706433/push",
  "https://0x7f000001/push",
  "https://example/push",
  "https://example.123/push",
  "not a url",
  "https:///push",
];

describe("isSafePushEndpoint (SSRF guard)", () => {
  it.each(BLOCKED_ENDPOINTS)("rejects %s", (endpoint) => {
    expect(isSafePushEndpoint(endpoint)).toBe(false);
  });

  it.each(VALID_ENDPOINTS)("accepts %s", (endpoint) => {
    expect(isSafePushEndpoint(endpoint)).toBe(true);
  });

  it("rejects empty and over-long endpoints", () => {
    expect(isSafePushEndpoint("")).toBe(false);
    expect(
      isSafePushEndpoint(`https://fcm.googleapis.com/${"a".repeat(2048)}`),
    ).toBe(false);
  });

  it("rejects a non-URL string", () => {
    expect(isSafePushEndpoint("push.example.com/endpoint")).toBe(false);
  });
});

describe("pushSubscriptionInputSchema", () => {
  it("accepts a realistic subscription and trims the label", () => {
    const parsed = pushSubscriptionInputSchema.parse({
      endpoint: VALID_ENDPOINTS[0],
      keys: VALID_KEYS,
      deviceLabel: "  Phone  ",
    });

    expect(parsed.deviceLabel).toBe("Phone");
  });

  it("rejects a blocked endpoint", () => {
    const result = pushSubscriptionInputSchema.safeParse({
      endpoint: "https://127.0.0.1/push",
      keys: VALID_KEYS,
    });

    expect(result.success).toBe(false);
  });

  it("rejects malformed keys and extra keys", () => {
    expect(
      pushSubscriptionInputSchema.safeParse({
        endpoint: VALID_ENDPOINTS[0],
        keys: { p256dh: "short", auth: VALID_KEYS.auth },
      }).success,
    ).toBe(false);
    expect(
      pushSubscriptionInputSchema.safeParse({
        endpoint: VALID_ENDPOINTS[0],
        keys: { ...VALID_KEYS, extra: "no" },
      }).success,
    ).toBe(false);
  });

  it("rejects an extra top-level field and an over-long label", () => {
    expect(
      pushSubscriptionInputSchema.safeParse({
        endpoint: VALID_ENDPOINTS[0],
        keys: VALID_KEYS,
        userId: "someone-else",
      }).success,
    ).toBe(false);
    expect(
      pushSubscriptionInputSchema.safeParse({
        endpoint: VALID_ENDPOINTS[0],
        keys: VALID_KEYS,
        deviceLabel: "x".repeat(61),
      }).success,
    ).toBe(false);
  });
});

describe("deletePushSubscriptionSchema", () => {
  const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

  it("accepts exactly one identifier", () => {
    expect(
      deletePushSubscriptionSchema.safeParse({ endpoint: VALID_ENDPOINTS[0] })
        .success,
    ).toBe(true);
    expect(deletePushSubscriptionSchema.safeParse({ id }).success).toBe(true);
  });

  it("rejects an empty body, both identifiers, and a non-UUID id", () => {
    expect(deletePushSubscriptionSchema.safeParse({}).success).toBe(false);
    expect(
      deletePushSubscriptionSchema.safeParse({
        endpoint: VALID_ENDPOINTS[0],
        id,
      }).success,
    ).toBe(false);
    expect(deletePushSubscriptionSchema.safeParse({ id: "nope" }).success).toBe(
      false,
    );
  });
});

describe("updateReminderPreferencesSchema", () => {
  it("accepts every bounded value", () => {
    expect(
      updateReminderPreferencesSchema.safeParse({
        enabled: true,
        upcomingEnabled: false,
        upcomingLeadDays: 1,
        lateEnabled: true,
        showReminderDetails: true,
        timezone: "America/Toronto",
        preferredHourLocal: 23,
      }).success,
    ).toBe(true);
    expect(
      updateReminderPreferencesSchema.safeParse({ upcomingLeadDays: 5 }).success,
    ).toBe(true);
    expect(
      updateReminderPreferencesSchema.safeParse({ preferredHourLocal: 0 })
        .success,
    ).toBe(true);
  });

  it("rejects lead days outside 1..5 and hours outside 0..23", () => {
    for (const upcomingLeadDays of [0, 6]) {
      expect(
        updateReminderPreferencesSchema.safeParse({ upcomingLeadDays }).success,
      ).toBe(false);
    }
    for (const preferredHourLocal of [-1, 24]) {
      expect(
        updateReminderPreferencesSchema.safeParse({ preferredHourLocal })
          .success,
      ).toBe(false);
    }
  });

  it("rejects an invalid timezone and an empty patch", () => {
    expect(
      updateReminderPreferencesSchema.safeParse({ timezone: "Mars/Olympus" })
        .success,
    ).toBe(false);
    expect(updateReminderPreferencesSchema.safeParse({}).success).toBe(false);
  });

  it("rejects an extra field", () => {
    expect(
      updateReminderPreferencesSchema.safeParse({
        enabled: true,
        userId: "someone-else",
      }).success,
    ).toBe(false);
  });
});

describe("isValidIanaTimezone", () => {
  it.each([
    "UTC",
    "America/Toronto",
    "Asia/Tokyo",
    "Europe/Berlin",
    "Etc/GMT+5",
  ])("accepts %s", (timezone) => {
    expect(isValidIanaTimezone(timezone)).toBe(true);
  });

  it.each(["", "not/a/zone", "America/NotReal", "x".repeat(65), " UTC"])(
    "rejects %s",
    (timezone) => {
      expect(isValidIanaTimezone(timezone)).toBe(false);
    },
  );
});

describe("subscription cap", () => {
  it("is 10 devices per account", () => {
    expect(MAX_PUSH_SUBSCRIPTIONS_PER_USER).toBe(10);
  });
});

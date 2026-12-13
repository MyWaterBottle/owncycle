import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  requireApiSession: vi.fn(),
  getSettings: vi.fn(),
  updatePreferences: vi.fn(),
  saveSubscription: vi.fn(),
  deleteSubscription: vi.fn(),
  sendTest: vi.fn(),
  runDispatch: vi.fn(),
  isPushConfigured: vi.fn(),
}));

vi.mock("@/lib/session", () => ({
  requireApiSession: (...args: unknown[]) => mocks.requireApiSession(...args),
}));

vi.mock("@/features/reminders/reminders", () => {
  class PushNotConfiguredError extends Error {}
  class PushSubscriptionCapError extends Error {}
  class NoPushSubscriptionsError extends Error {}

  return {
    getReminderSettingsForUser: (...args: unknown[]) =>
      mocks.getSettings(...args),
    updateReminderPreferencesForUser: (...args: unknown[]) =>
      mocks.updatePreferences(...args),
    savePushSubscriptionForUser: (...args: unknown[]) =>
      mocks.saveSubscription(...args),
    deletePushSubscriptionForUser: (...args: unknown[]) =>
      mocks.deleteSubscription(...args),
    sendTestNotificationForUser: (...args: unknown[]) => mocks.sendTest(...args),
    runDueRemindersDispatch: (...args: unknown[]) => mocks.runDispatch(...args),
    PushNotConfiguredError,
    PushSubscriptionCapError,
    NoPushSubscriptionsError,
  };
});

vi.mock("@/lib/web-push", () => ({
  isWebPushConfigured: (...args: unknown[]) => mocks.isPushConfigured(...args),
}));

const rateLimitMocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  pruneExpiredRateLimitBuckets: vi.fn(),
}));

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/rate-limit")>();
  return {
    ...actual,
    enforceRateLimit: rateLimitMocks.enforceRateLimit,
    pruneExpiredRateLimitBuckets: rateLimitMocks.pruneExpiredRateLimitBuckets,
  };
});

import {
  GET as getPreferences,
  PATCH as patchPreferences,
} from "@/app/api/reminders/preferences/route";
import {
  DELETE as deleteSubscription,
  POST as postSubscription,
} from "@/app/api/reminders/subscriptions/route";
import { POST as postTest } from "@/app/api/reminders/test/route";
import { GET as getCron } from "@/app/api/cron/reminders/route";
import {
  NoPushSubscriptionsError,
  PushNotConfiguredError,
  PushSubscriptionCapError,
} from "@/features/reminders/reminders";

const USER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const VALID_KEYS = {
  p256dh: "B".repeat(87),
  auth: "A".repeat(22),
};

const SETTINGS = {
  preferences: {
    enabled: false,
    upcomingEnabled: true,
    upcomingLeadDays: 2,
    lateEnabled: true,
    showReminderDetails: false,
    timezone: "UTC",
    preferredHourLocal: 12,
  },
  devices: [],
  pushConfigured: true,
  vapidPublicKey: "public-key",
};

function authorized(): unknown {
  return { ok: true, session: { user: { id: USER_ID } } };
}

function unauthorized(): unknown {
  return {
    ok: false,
    response: NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    ),
  };
}

function rateLimited(): unknown {
  return {
    ok: false,
    response: NextResponse.json(
      { error: "Too many requests. Please try again later." },
      {
        status: 429,
        headers: { "Cache-Control": "no-store", "Retry-After": "300" },
      },
    ),
  };
}

function jsonRequest(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Request {
  const requestHeaders: Record<string, string> = { ...headers };
  let requestBody: string | undefined;
  if (body !== undefined) {
    requestHeaders["content-type"] = "application/json";
    requestBody = typeof body === "string" ? body : JSON.stringify(body);
  }
  return new Request(`http://localhost${path}`, {
    method,
    headers: requestHeaders,
    body: requestBody,
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  rateLimitMocks.enforceRateLimit.mockResolvedValue({ ok: true });
  rateLimitMocks.pruneExpiredRateLimitBuckets.mockResolvedValue(0);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /api/reminders/preferences", () => {
  it("returns 401 with no-store when unauthenticated", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(unauthorized());

    const response = await getPreferences();

    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(mocks.getSettings).not.toHaveBeenCalled();
  });

  it("returns the settings with no-store", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(authorized());
    mocks.getSettings.mockResolvedValueOnce(SETTINGS);

    const response = await getPreferences();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual(SETTINGS);
    expect(mocks.getSettings).toHaveBeenCalledWith(USER_ID);
  });

  it("returns a generic 500 without echoing the raw error", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(authorized());
    mocks.getSettings.mockRejectedValueOnce(
      new Error('relation "ReminderPreferences" does not exist'),
    );

    const response = await getPreferences();
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body).toEqual({ error: "Internal server error" });
    expect(JSON.stringify(body)).not.toContain("relation");
  });
});

describe("PATCH /api/reminders/preferences", () => {
  it("returns 401 when unauthenticated", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(unauthorized());

    const response = await patchPreferences(
      jsonRequest("PATCH", "/api/reminders/preferences", { enabled: true }),
    );

    expect(response.status).toBe(401);
    expect(mocks.updatePreferences).not.toHaveBeenCalled();
  });

  it("returns 400 for malformed JSON", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(authorized());

    const response = await patchPreferences(
      jsonRequest("PATCH", "/api/reminders/preferences", "{not json"),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid JSON payload" });
  });

  it("returns 400 for an empty or extra-key patch", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(authorized());
    const empty = await patchPreferences(
      jsonRequest("PATCH", "/api/reminders/preferences", {}),
    );
    expect(empty.status).toBe(400);

    mocks.requireApiSession.mockResolvedValueOnce(authorized());
    const extra = await patchPreferences(
      jsonRequest("PATCH", "/api/reminders/preferences", {
        enabled: true,
        userId: "someone-else",
      }),
    );
    expect(extra.status).toBe(400);
    expect(mocks.updatePreferences).not.toHaveBeenCalled();
  });

  it("returns 400 for out-of-range lead days", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(authorized());

    const response = await patchPreferences(
      jsonRequest("PATCH", "/api/reminders/preferences", {
        upcomingLeadDays: 9,
      }),
    );

    expect(response.status).toBe(400);
    expect(mocks.updatePreferences).not.toHaveBeenCalled();
  });

  it("saves preferences for the session's own user", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(authorized());
    mocks.updatePreferences.mockResolvedValueOnce({
      ...SETTINGS.preferences,
      enabled: true,
    });

    const response = await patchPreferences(
      jsonRequest("PATCH", "/api/reminders/preferences", { enabled: true }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({
      preferences: { ...SETTINGS.preferences, enabled: true },
    });
    expect(mocks.updatePreferences).toHaveBeenCalledWith(USER_ID, {
      enabled: true,
    });
  });

  it("returns a generic 500 on a database failure", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(authorized());
    mocks.updatePreferences.mockRejectedValueOnce(
      new Error("connection refused"),
    );

    const response = await patchPreferences(
      jsonRequest("PATCH", "/api/reminders/preferences", { enabled: true }),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Internal server error" });
  });
});

describe("POST /api/reminders/subscriptions", () => {
  const validBody = {
    endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
    keys: VALID_KEYS,
    deviceLabel: "Phone",
  };

  it("returns 401 when unauthenticated", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(unauthorized());

    const response = await postSubscription(
      jsonRequest("POST", "/api/reminders/subscriptions", validBody),
    );

    expect(response.status).toBe(401);
    expect(mocks.saveSubscription).not.toHaveBeenCalled();
  });

  it("returns 429 with Retry-After before saving a device", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(authorized());
    rateLimitMocks.enforceRateLimit.mockResolvedValueOnce(rateLimited());

    const response = await postSubscription(
      jsonRequest("POST", "/api/reminders/subscriptions", validBody),
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("300");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(mocks.saveSubscription).not.toHaveBeenCalled();
    expect(rateLimitMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: "api:reminders:subscribe",
        identifier: USER_ID,
      }),
    );
  });

  it("returns 400 for a blocked endpoint", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(authorized());

    const response = await postSubscription(
      jsonRequest("POST", "/api/reminders/subscriptions", {
        ...validBody,
        endpoint: "https://127.0.0.1/push",
      }),
    );

    expect(response.status).toBe(400);
    expect(mocks.saveSubscription).not.toHaveBeenCalled();
  });

  it("returns 409 when the per-user cap is reached", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(authorized());
    mocks.saveSubscription.mockRejectedValueOnce(
      new PushSubscriptionCapError(),
    );

    const response = await postSubscription(
      jsonRequest("POST", "/api/reminders/subscriptions", validBody),
    );

    expect(response.status).toBe(409);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("returns the saved device", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(authorized());
    const device = {
      id: "device-1",
      deviceLabel: "Phone",
      createdAt: "2026-12-12T12:00:00.000Z",
    };
    mocks.saveSubscription.mockResolvedValueOnce(device);

    const response = await postSubscription(
      jsonRequest("POST", "/api/reminders/subscriptions", validBody),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ device });
    expect(mocks.saveSubscription).toHaveBeenCalledWith(USER_ID, validBody);
  });
});

describe("DELETE /api/reminders/subscriptions", () => {
  it("returns 401 when unauthenticated", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(unauthorized());

    const response = await deleteSubscription(
      jsonRequest("DELETE", "/api/reminders/subscriptions", {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      }),
    );

    expect(response.status).toBe(401);
  });

  it("returns 400 for an ambiguous or empty body", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(authorized());
    const empty = await deleteSubscription(
      jsonRequest("DELETE", "/api/reminders/subscriptions", {}),
    );
    expect(empty.status).toBe(400);

    mocks.requireApiSession.mockResolvedValueOnce(authorized());
    const ambiguous = await deleteSubscription(
      jsonRequest("DELETE", "/api/reminders/subscriptions", {
        endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      }),
    );
    expect(ambiguous.status).toBe(400);
    expect(mocks.deleteSubscription).not.toHaveBeenCalled();
  });

  it("returns 200 with the scoped delete result", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(authorized());
    mocks.deleteSubscription.mockResolvedValueOnce(true);

    const response = await deleteSubscription(
      jsonRequest("DELETE", "/api/reminders/subscriptions", {
        endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ deleted: true });
    expect(mocks.deleteSubscription).toHaveBeenCalledWith(USER_ID, {
      endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
    });
  });
});

describe("POST /api/reminders/test", () => {
  it("returns 401 when unauthenticated", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(unauthorized());

    const response = await postTest(
      jsonRequest("POST", "/api/reminders/test", {}),
    );

    expect(response.status).toBe(401);
  });

  it("returns 429 with Retry-After before sending a test push", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(authorized());
    rateLimitMocks.enforceRateLimit.mockResolvedValueOnce(rateLimited());

    const response = await postTest(
      jsonRequest("POST", "/api/reminders/test", {}),
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("300");
    expect(mocks.sendTest).not.toHaveBeenCalled();
    expect(rateLimitMocks.enforceRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: "api:reminders:test",
        identifier: USER_ID,
      }),
    );
  });

  it("returns 400 for malformed JSON or an extra field", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(authorized());
    const malformed = await postTest(
      jsonRequest("POST", "/api/reminders/test", "{not json"),
    );
    expect(malformed.status).toBe(400);

    mocks.requireApiSession.mockResolvedValueOnce(authorized());
    const extra = await postTest(
      jsonRequest("POST", "/api/reminders/test", { endpoint: "x" }),
    );
    expect(extra.status).toBe(400);
  });

  it("returns 503 when push is not configured", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(authorized());
    mocks.sendTest.mockRejectedValueOnce(new PushNotConfiguredError());

    const response = await postTest(
      jsonRequest("POST", "/api/reminders/test", {}),
    );

    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("returns 400 when no device is registered", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(authorized());
    mocks.sendTest.mockRejectedValueOnce(new NoPushSubscriptionsError());

    const response = await postTest(
      jsonRequest("POST", "/api/reminders/test", {}),
    );

    expect(response.status).toBe(400);
  });

  it("returns delivery counts", async () => {
    mocks.requireApiSession.mockResolvedValueOnce(authorized());
    mocks.sendTest.mockResolvedValueOnce({ sentCount: 2, prunedCount: 1 });

    const response = await postTest(
      jsonRequest("POST", "/api/reminders/test", {}),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ sentCount: 2, prunedCount: 1 });
    expect(mocks.sendTest).toHaveBeenCalledWith(USER_ID);
  });
});

describe("GET /api/cron/reminders", () => {
  it("fails closed with 503 when CRON_SECRET is missing", async () => {
    vi.stubEnv("CRON_SECRET", "");

    const response = await getCron(
      jsonRequest("GET", "/api/cron/reminders"),
    );

    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(mocks.runDispatch).not.toHaveBeenCalled();
  });

  it("returns 401 without an Authorization header", async () => {
    vi.stubEnv("CRON_SECRET", "test-secret");

    const response = await getCron(
      jsonRequest("GET", "/api/cron/reminders"),
    );

    expect(response.status).toBe(401);
    expect(mocks.runDispatch).not.toHaveBeenCalled();
  });

  it("returns 401 for a wrong bearer token", async () => {
    vi.stubEnv("CRON_SECRET", "test-secret");

    const response = await getCron(
      jsonRequest("GET", "/api/cron/reminders", undefined, {
        authorization: "Bearer wrong-secret",
      }),
    );

    expect(response.status).toBe(401);
    expect(mocks.runDispatch).not.toHaveBeenCalled();
  });

  it("returns 503 when Web Push is not configured", async () => {
    vi.stubEnv("CRON_SECRET", "test-secret");
    mocks.isPushConfigured.mockReturnValueOnce(false);

    const response = await getCron(
      jsonRequest("GET", "/api/cron/reminders", undefined, {
        authorization: "Bearer test-secret",
      }),
    );

    expect(response.status).toBe(503);
    expect(mocks.runDispatch).not.toHaveBeenCalled();
  });

  it("dispatches and returns aggregate counts for a valid token", async () => {
    vi.stubEnv("CRON_SECRET", "test-secret");
    mocks.isPushConfigured.mockReturnValueOnce(true);
    mocks.runDispatch.mockResolvedValueOnce({
      checkedUsers: 3,
      sentNotifications: 2,
      prunedSubscriptions: 1,
    });

    const response = await getCron(
      jsonRequest("GET", "/api/cron/reminders", undefined, {
        authorization: "Bearer test-secret",
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({
      ok: true,
      checkedUsers: 3,
      sentNotifications: 2,
      prunedSubscriptions: 1,
    });
    expect(mocks.runDispatch).toHaveBeenCalledTimes(1);
    expect(rateLimitMocks.pruneExpiredRateLimitBuckets).toHaveBeenCalledTimes(1);
  });

  it("still dispatches when pruning expired buckets fails", async () => {
    vi.stubEnv("CRON_SECRET", "test-secret");
    mocks.isPushConfigured.mockReturnValueOnce(true);
    rateLimitMocks.pruneExpiredRateLimitBuckets.mockRejectedValueOnce(
      new Error('relation "RateLimitBucket" does not exist'),
    );
    mocks.runDispatch.mockResolvedValueOnce({
      checkedUsers: 1,
      sentNotifications: 0,
      prunedSubscriptions: 0,
    });

    const response = await getCron(
      jsonRequest("GET", "/api/cron/reminders", undefined, {
        authorization: "Bearer test-secret",
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      checkedUsers: 1,
      sentNotifications: 0,
      prunedSubscriptions: 0,
    });
  });
});

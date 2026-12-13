import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";

const webPush = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("@/lib/web-push", () => ({
  isWebPushConfigured: () => true,
  getVapidPublicKey: () => "test-vapid-public-key",
  sendWebPushNotification: (...args: unknown[]) => webPush.send(...args),
}));

import {
  deletePushSubscriptionForUser,
  PushSubscriptionCapError,
  runDueRemindersDispatch,
  savePushSubscriptionForUser,
} from "@/features/reminders/reminders";
import { MAX_PUSH_SUBSCRIPTIONS_PER_USER } from "@/features/reminders/reminder-schemas";

let userCounter = 0;

async function createUser(label = "Reminder User") {
  userCounter += 1;
  return db.user.create({
    data: {
      name: label,
      email: `reminders-${Date.now()}-${userCounter}@example.com`,
      emailVerified: true,
    },
  });
}

function utcDate(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}

function keys(index = 0) {
  return {
    p256dh: `${String(index).padStart(2, "0")}${"B".repeat(40)}`,
    auth: `auth-${index}`,
  };
}

async function seedDueUser(options: { showReminderDetails?: boolean } = {}) {
  const user = await createUser();
  await db.reminderPreferences.create({
    data: {
      userId: user.id,
      enabled: true,
      upcomingEnabled: true,
      upcomingLeadDays: 2,
      lateEnabled: true,
      preferredHourLocal: 12,
      timezone: "UTC",
      showReminderDetails: options.showReminderDetails ?? false,
    },
  });

  for (const period of [
    { startDate: "2026-10-01", endDate: "2026-10-05" },
    { startDate: "2026-10-29", endDate: "2026-11-02" },
  ]) {
    await db.period.create({
      data: {
        userId: user.id,
        startDate: utcDate(period.startDate),
        endDate: utcDate(period.endDate),
        privateNoteEncrypted: "v1:not-real:ciphertext:do-not-read",
      },
    });
  }

  await savePushSubscriptionForUser(user.id, {
    endpoint: "https://push.example.com/due-device",
    keys: keys(),
    deviceLabel: "Phone",
  });

  return { user };
}

const DUE_NOW = new Date("2026-11-23T17:00:00.000Z");
const LATE_NOW = new Date("2026-11-30T17:00:00.000Z");

beforeEach(async () => {
  // User deletion cascades to Period, ReminderPreferences and PushSubscription.
  await db.user.deleteMany();
  webPush.send.mockReset();
});

afterAll(async () => {
  await db.$disconnect();
});

describe("reminder migration CHECK constraints", () => {
  it("rejects out-of-range lead days and delivery hours at the database", async () => {
    const user = await createUser();

    await expect(
      db.reminderPreferences.create({
        data: { userId: user.id, upcomingLeadDays: 0 },
      }),
    ).rejects.toThrow(/upcomingLeadDays_range|23514/);

    await expect(
      db.reminderPreferences.create({
        data: { userId: user.id, upcomingLeadDays: 6 },
      }),
    ).rejects.toThrow(/upcomingLeadDays_range|23514/);

    await expect(
      db.reminderPreferences.create({
        data: { userId: user.id, preferredHourLocal: -1 },
      }),
    ).rejects.toThrow(/preferredHourLocal_range|23514/);

    await expect(
      db.reminderPreferences.create({
        data: { userId: user.id, preferredHourLocal: 24 },
      }),
    ).rejects.toThrow(/preferredHourLocal_range|23514/);

    const valid = await db.reminderPreferences.create({
      data: { userId: user.id, upcomingLeadDays: 5, preferredHourLocal: 0 },
    });
    expect(valid.upcomingLeadDays).toBe(5);
    expect(valid.preferredHourLocal).toBe(0);
  });
});

describe("push subscription storage", () => {
  it("caps a user at 10 devices and re-associates an existing endpoint", async () => {
    const owner = await createUser("Owner");

    for (let index = 0; index < MAX_PUSH_SUBSCRIPTIONS_PER_USER; index += 1) {
      await savePushSubscriptionForUser(owner.id, {
        endpoint: `https://push.example.com/device-${index}`,
        keys: keys(index),
        deviceLabel: `Device ${index}`,
      });
    }
    expect(
      await db.pushSubscription.count({ where: { userId: owner.id } }),
    ).toBe(MAX_PUSH_SUBSCRIPTIONS_PER_USER);

    await expect(
      savePushSubscriptionForUser(owner.id, {
        endpoint: "https://push.example.com/overflow",
        keys: keys(99),
        deviceLabel: "Overflow",
      }),
    ).rejects.toBeInstanceOf(PushSubscriptionCapError);

    expect(
      await db.pushSubscription.count({ where: { userId: owner.id } }),
    ).toBe(MAX_PUSH_SUBSCRIPTIONS_PER_USER);

    const other = await createUser("Other");
    // Cross-user reassignment must still respect the recipient's cap: fill `other`
    // to 10 devices first and verify claiming `owner`'s endpoint is rejected.
    for (let index = 0; index < MAX_PUSH_SUBSCRIPTIONS_PER_USER; index += 1) {
      await savePushSubscriptionForUser(other.id, {
        endpoint: `https://push.example.com/other-${index}`,
        keys: keys(index + 20),
        deviceLabel: `Other ${index}`,
      });
    }
    await expect(
      savePushSubscriptionForUser(other.id, {
        endpoint: "https://push.example.com/device-0",
        keys: keys(77),
        deviceLabel: "Blocked takeover",
      }),
    ).rejects.toBeInstanceOf(PushSubscriptionCapError);

    // Once `other` frees one slot, re-associating the shared browser succeeds.
    await deletePushSubscriptionForUser(other.id, {
      endpoint: "https://push.example.com/other-0",
    });
    const moved = await savePushSubscriptionForUser(other.id, {
      endpoint: "https://push.example.com/device-0",
      keys: keys(0),
      deviceLabel: "Moved",
    });

    expect(await db.pushSubscription.count({ where: { userId: other.id } })).toBe(
      MAX_PUSH_SUBSCRIPTIONS_PER_USER,
    );
    expect(
      (
        await db.pushSubscription.findUniqueOrThrow({
          where: { id: moved.id },
        })
      ).userId,
    ).toBe(other.id);
    expect(
      await db.pushSubscription.count({ where: { userId: owner.id } }),
    ).toBe(MAX_PUSH_SUBSCRIPTIONS_PER_USER - 1);
  });

  it("never deletes another user's subscription by id or endpoint", async () => {
    const owner = await createUser("Owner");
    const stranger = await createUser("Stranger");
    const device = await savePushSubscriptionForUser(owner.id, {
      endpoint: "https://push.example.com/owner-device",
      keys: keys(),
    });

    expect(
      await deletePushSubscriptionForUser(stranger.id, { id: device.id }),
    ).toBe(false);
    expect(
      await deletePushSubscriptionForUser(stranger.id, {
        endpoint: "https://push.example.com/owner-device",
      }),
    ).toBe(false);
    expect(
      await db.pushSubscription.count({ where: { id: device.id } }),
    ).toBe(1);

    expect(
      await deletePushSubscriptionForUser(owner.id, { id: device.id }),
    ).toBe(true);
    expect(
      await db.pushSubscription.count({ where: { id: device.id } }),
    ).toBe(0);
  });
});

describe("runDueRemindersDispatch", () => {
  it("sends one upcoming reminder, then dedupes the same window", async () => {
    const { user } = await seedDueUser();
    webPush.send.mockResolvedValue("sent");

    const first = await runDueRemindersDispatch(DUE_NOW);
    expect(first).toEqual({
      checkedUsers: 1,
      sentNotifications: 1,
      prunedSubscriptions: 0,
    });
    expect(webPush.send).toHaveBeenCalledTimes(1);

    const saved = await db.reminderPreferences.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(saved.lastUpcomingWindowKey).toBe("2026-11-24");

    const second = await runDueRemindersDispatch(DUE_NOW);
    expect(second).toEqual({
      checkedUsers: 1,
      sentNotifications: 0,
      prunedSubscriptions: 0,
    });
    expect(webPush.send).toHaveBeenCalledTimes(1);
  });

  it("sends one late nudge, then dedupes the same window", async () => {
    const { user } = await seedDueUser();
    webPush.send.mockResolvedValue("sent");

    const first = await runDueRemindersDispatch(LATE_NOW);
    expect(first.sentNotifications).toBe(1);

    const saved = await db.reminderPreferences.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(saved.lastLateWindowKey).toBe("2026-11-28");

    const second = await runDueRemindersDispatch(LATE_NOW);
    expect(second.sentNotifications).toBe(0);
    expect(webPush.send).toHaveBeenCalledTimes(1);
  });

  it("prunes a 410-gone subscription without marking the window sent", async () => {
    const { user } = await seedDueUser();
    webPush.send.mockResolvedValue("gone");

    const result = await runDueRemindersDispatch(DUE_NOW);

    expect(result).toEqual({
      checkedUsers: 1,
      sentNotifications: 0,
      prunedSubscriptions: 1,
    });
    expect(
      await db.pushSubscription.count({ where: { userId: user.id } }),
    ).toBe(0);

    const saved = await db.reminderPreferences.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(saved.lastUpcomingWindowKey).toBeNull();
  });

  it("touches no private note, DEK, or period day data", async () => {
    const { user } = await seedDueUser();
    webPush.send.mockResolvedValue("sent");

    await runDueRemindersDispatch(DUE_NOW);

    const payload = webPush.send.mock.calls[0][1] as {
      title: string;
      body: string;
      url: string;
    };
    const serializedPayload = JSON.stringify(payload);
    expect(serializedPayload).not.toContain("do-not-read");
    expect(serializedPayload).not.toContain("privateNote");
    expect(serializedPayload).not.toContain("2026-");

    expect(
      await db.userEncryptionKey.count({ where: { userId: user.id } }),
    ).toBe(0);
    expect(await db.periodDay.count()).toBe(0);

    const periods = await db.period.findMany({
      where: { userId: user.id },
      select: { privateNoteEncrypted: true },
    });
    expect(
      periods.every(
        (period) =>
          period.privateNoteEncrypted === "v1:not-real:ciphertext:do-not-read",
      ),
    ).toBe(true);
  });

  it("keeps descriptive copy date-free when the owner opted in", async () => {
    await seedDueUser({ showReminderDetails: true });
    webPush.send.mockResolvedValue("sent");

    await runDueRemindersDispatch(DUE_NOW);

    const payload = webPush.send.mock.calls[0][1] as {
      title: string;
      body: string;
      url: string;
    };
    expect(payload.body).toBe(
      "Your estimated cycle window is coming up. Open OwnCycle to view.",
    );
    expect(JSON.stringify(payload)).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it("skips users who switched to Viewer-only mode", async () => {
    const { user } = await seedDueUser();
    await db.user.update({
      where: { id: user.id },
      data: { trackingEnabled: false },
    });
    webPush.send.mockResolvedValue("sent");

    const result = await runDueRemindersDispatch(DUE_NOW);

    expect(result).toEqual({
      checkedUsers: 0,
      sentNotifications: 0,
      prunedSubscriptions: 0,
    });
    expect(webPush.send).not.toHaveBeenCalled();
  });
});

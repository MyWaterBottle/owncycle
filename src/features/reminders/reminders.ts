import { db } from "@/lib/db";
import { formatUtcDateToIso } from "@/features/cycles/dates";
import {
  getVapidPublicKey,
  isWebPushConfigured,
  sendWebPushNotification,
} from "@/lib/web-push";
import {
  buildPushPayload,
  evaluateDueReminder,
  type ReminderPreferencesForEngine,
  type ReminderPeriodForEngine,
} from "./reminder-engine";
import {
  DEFAULT_REMINDER_PREFERENCES,
  MAX_PUSH_SUBSCRIPTIONS_PER_USER,
  type DeletePushSubscriptionInput,
  type PushSubscriptionInput,
  type ReminderDeviceDto,
  type ReminderPreferencesDto,
  type ReminderSettingsDto,
  type UpdateReminderPreferencesInput,
} from "./reminder-schemas";

export class PushNotConfiguredError extends Error {
  constructor() {
    super("Web Push is not configured.");
    this.name = "PushNotConfiguredError";
  }
}

export class PushSubscriptionCapError extends Error {
  constructor() {
    super("This account already has the maximum number of notification devices.");
    this.name = "PushSubscriptionCapError";
  }
}

export class NoPushSubscriptionsError extends Error {
  constructor() {
    super("No notification devices are enabled.");
    this.name = "NoPushSubscriptionsError";
  }
}

const PREFERENCE_SELECT = {
  enabled: true,
  upcomingEnabled: true,
  upcomingLeadDays: true,
  lateEnabled: true,
  showReminderDetails: true,
  timezone: true,
  preferredHourLocal: true,
} as const;

const DEVICE_SELECT = {
  id: true,
  deviceLabel: true,
  createdAt: true,
} as const;

function toPreferencesDto(row: ReminderPreferencesDto): ReminderPreferencesDto {
  return {
    enabled: row.enabled,
    upcomingEnabled: row.upcomingEnabled,
    upcomingLeadDays: row.upcomingLeadDays,
    lateEnabled: row.lateEnabled,
    showReminderDetails: row.showReminderDetails,
    timezone: row.timezone,
    preferredHourLocal: row.preferredHourLocal,
  };
}

function toDeviceDto(row: {
  id: string;
  deviceLabel: string | null;
  createdAt: Date;
}): ReminderDeviceDto {
  return {
    id: row.id,
    deviceLabel: row.deviceLabel,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function getReminderSettingsForUser(
  userId: string,
): Promise<ReminderSettingsDto> {
  const [preferencesRow, devices] = await Promise.all([
    db.reminderPreferences.findUnique({
      where: { userId },
      select: PREFERENCE_SELECT,
    }),
    db.pushSubscription.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: DEVICE_SELECT,
    }),
  ]);

  return {
    preferences: preferencesRow
      ? toPreferencesDto(preferencesRow)
      : { ...DEFAULT_REMINDER_PREFERENCES },
    devices: devices.map(toDeviceDto),
    pushConfigured: isWebPushConfigured(),
    vapidPublicKey: getVapidPublicKey(),
  };
}

export async function updateReminderPreferencesForUser(
  userId: string,
  input: UpdateReminderPreferencesInput,
): Promise<ReminderPreferencesDto> {
  const data: Partial<ReminderPreferencesDto> = {};
  if (input.enabled !== undefined) data.enabled = input.enabled;
  if (input.upcomingEnabled !== undefined) {
    data.upcomingEnabled = input.upcomingEnabled;
  }
  if (input.upcomingLeadDays !== undefined) {
    data.upcomingLeadDays = input.upcomingLeadDays;
  }
  if (input.lateEnabled !== undefined) data.lateEnabled = input.lateEnabled;
  if (input.showReminderDetails !== undefined) {
    data.showReminderDetails = input.showReminderDetails;
  }
  if (input.timezone !== undefined) data.timezone = input.timezone;
  if (input.preferredHourLocal !== undefined) {
    data.preferredHourLocal = input.preferredHourLocal;
  }

  const saved = await db.reminderPreferences.upsert({
    where: { userId },
    create: { userId, ...data },
    update: data,
    select: PREFERENCE_SELECT,
  });

  return toPreferencesDto(saved);
}

/**
 * Registers or re-associates one browser subscription. The `FOR NO KEY UPDATE`
 * lock on the user row serializes concurrent saves, so two requests cannot both
 * read a count below the cap and then insert past it (ADR 0017).
 */
export async function savePushSubscriptionForUser(
  userId: string,
  input: PushSubscriptionInput,
): Promise<ReminderDeviceDto> {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`;

    const existing = await tx.pushSubscription.findUnique({
      where: { endpoint: input.endpoint },
      select: { id: true, userId: true },
    });

    if (existing && existing.userId === userId) {
      const updated = await tx.pushSubscription.update({
        where: { endpoint: input.endpoint },
        data: {
          p256dh: input.keys.p256dh,
          auth: input.keys.auth,
          deviceLabel: input.deviceLabel ?? null,
        },
        select: DEVICE_SELECT,
      });
      return toDeviceDto(updated);
    }

    const count = await tx.pushSubscription.count({ where: { userId } });
    if (count >= MAX_PUSH_SUBSCRIPTIONS_PER_USER) {
      throw new PushSubscriptionCapError();
    }

    if (existing) {
      // A shared browser switching accounts moves its row instead of leaving a
      // stale subscription pointed at the previous owner, while still honoring
      // the new user's per-account cap.
      const reassigned = await tx.pushSubscription.update({
        where: { endpoint: input.endpoint },
        data: {
          userId,
          p256dh: input.keys.p256dh,
          auth: input.keys.auth,
          deviceLabel: input.deviceLabel ?? null,
        },
        select: DEVICE_SELECT,
      });
      return toDeviceDto(reassigned);
    }

    const created = await tx.pushSubscription.create({
      data: {
        userId,
        endpoint: input.endpoint,
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
        deviceLabel: input.deviceLabel ?? null,
      },
      select: DEVICE_SELECT,
    });
    return toDeviceDto(created);
  });
}

/** Scoped to `userId`, so an id or endpoint from another account deletes nothing. */
export async function deletePushSubscriptionForUser(
  userId: string,
  target: DeletePushSubscriptionInput,
): Promise<boolean> {
  const where =
    "endpoint" in target
      ? { userId, endpoint: target.endpoint }
      : { userId, id: target.id };
  const result = await db.pushSubscription.deleteMany({ where });
  return result.count > 0;
}

export async function sendTestNotificationForUser(
  userId: string,
): Promise<{ sentCount: number; prunedCount: number }> {
  if (!isWebPushConfigured()) {
    throw new PushNotConfiguredError();
  }

  const [subscriptions, preferences] = await Promise.all([
    db.pushSubscription.findMany({
      where: { userId },
      select: { id: true, endpoint: true, p256dh: true, auth: true },
    }),
    db.reminderPreferences.findUnique({
      where: { userId },
      select: { showReminderDetails: true },
    }),
  ]);

  if (subscriptions.length === 0) {
    throw new NoPushSubscriptionsError();
  }

  const payload = buildPushPayload(
    "test",
    preferences?.showReminderDetails ?? false,
  );
  let sentCount = 0;
  const goneIds: string[] = [];

  for (const subscription of subscriptions) {
    try {
      const result = await sendWebPushNotification(subscription, payload);
      if (result === "sent") {
        sentCount += 1;
      } else {
        goneIds.push(subscription.id);
      }
    } catch {
      // A transient push-service failure must not fail the whole request.
    }
  }

  if (goneIds.length > 0) {
    await db.pushSubscription.deleteMany({
      where: { userId, id: { in: goneIds } },
    });
  }

  return { sentCount, prunedCount: goneIds.length };
}

export interface ReminderDispatchSummary {
  checkedUsers: number;
  sentNotifications: number;
  prunedSubscriptions: number;
}

/**
 * Hourly-ready dispatch (ADR 0017). Reads only the columns the estimator needs
 * from `Period` (never `privateNoteEncrypted`, `PeriodDay`, or a user DEK) and
 * returns aggregate counts with zero identifiers or health data.
 */
export async function runDueRemindersDispatch(
  now: Date = new Date(),
): Promise<ReminderDispatchSummary> {
  const candidates = await db.user.findMany({
    where: {
      trackingEnabled: true,
      reminderPreferences: { is: { enabled: true } },
      pushSubscriptions: { some: {} },
    },
    select: {
      id: true,
      reminderPreferences: {
        select: {
          ...PREFERENCE_SELECT,
          lastUpcomingWindowKey: true,
          lastLateWindowKey: true,
        },
      },
      pushSubscriptions: {
        select: { id: true, endpoint: true, p256dh: true, auth: true },
      },
      periods: {
        select: {
          id: true,
          startDate: true,
          endDate: true,
          includeLongGap: true,
        },
        orderBy: { startDate: "asc" },
      },
    },
  });

  let sentNotifications = 0;
  let prunedSubscriptions = 0;

  for (const candidate of candidates) {
    if (!candidate.reminderPreferences) {
      continue;
    }

    const preferences: ReminderPreferencesForEngine = {
      ...toPreferencesDto(candidate.reminderPreferences),
      lastUpcomingWindowKey:
        candidate.reminderPreferences.lastUpcomingWindowKey,
      lastLateWindowKey: candidate.reminderPreferences.lastLateWindowKey,
    };

    const periods: ReminderPeriodForEngine[] = candidate.periods.map(
      (period) => ({
        id: period.id,
        startDate: formatUtcDateToIso(period.startDate),
        endDate: period.endDate ? formatUtcDateToIso(period.endDate) : null,
        includeLongGap: period.includeLongGap,
      }),
    );

    const due = evaluateDueReminder({ periods, prefs: preferences, now });
    if (!due) {
      continue;
    }

    const payload = buildPushPayload(
      due.kind,
      preferences.showReminderDetails,
    );
    let sentForUser = 0;
    const goneIds: string[] = [];

    for (const subscription of candidate.pushSubscriptions) {
      try {
        const result = await sendWebPushNotification(subscription, payload);
        if (result === "sent") {
          sentForUser += 1;
        } else {
          goneIds.push(subscription.id);
        }
      } catch {
        // Keep trying other devices; the next run retries a transient failure.
      }
    }

    if (goneIds.length > 0) {
      await db.pushSubscription.deleteMany({
        where: { userId: candidate.id, id: { in: goneIds } },
      });
      prunedSubscriptions += goneIds.length;
    }

    if (sentForUser > 0) {
      await db.reminderPreferences.update({
        where: { userId: candidate.id },
        data:
          due.kind === "upcoming"
            ? { lastUpcomingWindowKey: due.windowKey }
            : { lastLateWindowKey: due.windowKey },
      });
      sentNotifications += sentForUser;
    }
  }

  return {
    checkedUsers: candidates.length,
    sentNotifications,
    prunedSubscriptions,
  };
}

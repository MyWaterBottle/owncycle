import { diffIsoDays, isValidIsoDate } from "@/features/cycles/dates";
import { estimateNextCycle } from "@/features/cycles/median";

export const REMINDER_TITLE = "OwnCycle";
export const DISCREET_REMINDER_BODY =
  "You have a cycle check-in waiting. Open OwnCycle to view.";
export const UPCOMING_DESCRIPTIVE_BODY =
  "Your estimated cycle window is coming up. Open OwnCycle to view.";
export const LATE_DESCRIPTIVE_BODY =
  "A few days past your estimated window — open OwnCycle if you need to log.";
export const TEST_REMINDER_BODY =
  "Test notification received. Your reminders are ready.";

export interface ReminderPreferencesForEngine {
  enabled: boolean;
  upcomingEnabled: boolean;
  upcomingLeadDays: number;
  lateEnabled: boolean;
  showReminderDetails: boolean;
  timezone: string;
  preferredHourLocal: number;
  lastUpcomingWindowKey: string | null;
  lastLateWindowKey: string | null;
}

export interface ReminderPeriodForEngine {
  id: string;
  startDate: string;
  endDate: string | null;
  includeLongGap?: boolean;
}

export interface DueReminder {
  kind: "upcoming" | "late";
  windowKey: string;
}

export interface PushNotificationPayload {
  title: string;
  body: string;
  url: string;
}

/**
 * The calendar date and wall-clock hour in the user's saved zone. Some ICU
 * builds return hour "24" for midnight with `hourCycle: "h23"`, so `% 24` maps
 * it to 0. An unreadable zone falls back to UTC rather than throwing in cron.
 */
export function getLocalDateAndHour(
  now: Date,
  timezone: string,
): { localDateIso: string; localHour: number } {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);

    const lookup = (type: string): string | undefined =>
      parts.find((part) => part.type === type)?.value;

    const year = lookup("year");
    const month = lookup("month");
    const day = lookup("day");
    const hour = lookup("hour");

    if (year && month && day && hour) {
      const localDateIso = `${year}-${month}-${day}`;
      const localHour = Number(hour) % 24;
      if (
        isValidIsoDate(localDateIso) &&
        Number.isInteger(localHour) &&
        localHour >= 0 &&
        localHour <= 23
      ) {
        return { localDateIso, localHour };
      }
    }
  } catch {
    // Invalid or unsupported timezone: use UTC below.
  }

  return {
    localDateIso: now.toISOString().slice(0, 10),
    localHour: now.getUTCHours(),
  };
}

/**
 * Decides the single reminder (if any) due for one user right now. A window is
 * identified by the estimated window edge, so the stored `last*WindowKey`
 * makes an hourly cron idempotent: the same window never fires twice.
 */
export function evaluateDueReminder({
  periods,
  prefs,
  now,
}: {
  periods: readonly ReminderPeriodForEngine[];
  prefs: ReminderPreferencesForEngine;
  now: Date;
}): DueReminder | null {
  if (!prefs.enabled) {
    return null;
  }

  const { localDateIso, localHour } = getLocalDateAndHour(now, prefs.timezone);
  if (localHour < prefs.preferredHourLocal) {
    return null;
  }

  // While a period is ongoing there is nothing to predict; stay quiet.
  if (periods.some((period) => period.endDate === null)) {
    return null;
  }

  const { estimate } = estimateNextCycle(periods);
  if (!estimate) {
    return null;
  }

  if (prefs.upcomingEnabled) {
    const daysUntil = diffIsoDays(localDateIso, estimate.windowStartDate);
    if (
      daysUntil >= 0 &&
      daysUntil <= prefs.upcomingLeadDays &&
      prefs.lastUpcomingWindowKey !== estimate.windowStartDate
    ) {
      return { kind: "upcoming", windowKey: estimate.windowStartDate };
    }
  }

  if (prefs.lateEnabled) {
    const daysPast = diffIsoDays(estimate.windowEndDate, localDateIso);
    if (
      daysPast >= 2 &&
      daysPast <= 14 &&
      prefs.lastLateWindowKey !== estimate.windowEndDate
    ) {
      return { kind: "late", windowKey: estimate.windowEndDate };
    }
  }

  return null;
}

/**
 * Lock-screen copy (Option B, ADR 0017): always date-free, flow-free,
 * note-free and free of medical/contraception claims, in both modes. The
 * descriptive variant is an explicit opt-in and only softens the wording.
 */
export function buildPushPayload(
  kind: "upcoming" | "late" | "test",
  showReminderDetails: boolean,
): PushNotificationPayload {
  const body =
    kind === "test"
      ? TEST_REMINDER_BODY
      : showReminderDetails
        ? kind === "upcoming"
          ? UPCOMING_DESCRIPTIVE_BODY
          : LATE_DESCRIPTIVE_BODY
        : DISCREET_REMINDER_BODY;

  return {
    title: REMINDER_TITLE,
    body,
    url: kind === "test" ? "/account" : "/dashboard",
  };
}

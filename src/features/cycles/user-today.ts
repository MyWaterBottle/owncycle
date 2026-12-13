import { db } from "@/lib/db";
import { isValidIanaTimezone } from "@/features/reminders/reminder-schemas";

const FALLBACK_TIME_ZONE = "UTC";

function formatInZone(timeZone: string, now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** `en-CA` formats as YYYY-MM-DD; an unusable zone must never throw a page. */
export function formatTodayInTimeZone(timeZone: string, now: Date): string {
  try {
    return formatInZone(timeZone, now);
  } catch (error) {
    if (error instanceof RangeError) {
      return formatInZone(FALLBACK_TIME_ZONE, now);
    }
    throw error;
  }
}

/**
 * The reminder timezone is the user's own clock — the same value the push
 * scheduler reads — so the calendar and the reminders never disagree on the day.
 */
export async function getUserTodayIso(userId: string): Promise<string> {
  const row = await db.reminderPreferences.findUnique({
    where: { userId },
    select: { timezone: true },
  });

  const timeZone =
    row && isValidIanaTimezone(row.timezone) ? row.timezone : FALLBACK_TIME_ZONE;

  return formatTodayInTimeZone(timeZone, new Date());
}

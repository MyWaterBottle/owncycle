import { describe, expect, it } from "vitest";
import {
  buildPushPayload,
  evaluateDueReminder,
  getLocalDateAndHour,
  type ReminderPeriodForEngine,
  type ReminderPreferencesForEngine,
} from "@/features/reminders/reminder-engine";

// Two complete periods with a 28-day gap: the estimate is a 2026-11-24 ..
// 2026-11-28 window around an expected 2026-11-26 start.
const PERIODS: ReminderPeriodForEngine[] = [
  { id: "p1", startDate: "2026-10-01", endDate: "2026-10-05" },
  { id: "p2", startDate: "2026-10-29", endDate: "2026-11-02" },
];

function basePrefs(
  overrides: Partial<ReminderPreferencesForEngine> = {},
): ReminderPreferencesForEngine {
  return {
    enabled: true,
    upcomingEnabled: true,
    upcomingLeadDays: 2,
    lateEnabled: true,
    showReminderDetails: false,
    timezone: "UTC",
    preferredHourLocal: 12,
    lastUpcomingWindowKey: null,
    lastLateWindowKey: null,
    ...overrides,
  };
}

function at(isoDate: string, hour = 17): Date {
  return new Date(
    `${isoDate}T${String(hour).padStart(2, "0")}:00:00.000Z`,
  );
}

describe("getLocalDateAndHour", () => {
  it("reads UTC directly", () => {
    expect(
      getLocalDateAndHour(new Date("2026-12-12T16:30:00.000Z"), "UTC"),
    ).toEqual({ localDateIso: "2026-12-12", localHour: 16 });
  });

  it("maps winter and summer offsets in America/Toronto", () => {
    expect(
      getLocalDateAndHour(
        new Date("2026-12-12T16:30:00.000Z"),
        "America/Toronto",
      ),
    ).toEqual({ localDateIso: "2026-12-12", localHour: 11 });

    expect(
      getLocalDateAndHour(
        new Date("2026-07-01T03:30:00.000Z"),
        "America/Toronto",
      ),
    ).toEqual({ localDateIso: "2026-06-30", localHour: 23 });
  });

  it("rolls the calendar date forward in Asia/Tokyo", () => {
    expect(
      getLocalDateAndHour(new Date("2026-12-12T16:30:00.000Z"), "Asia/Tokyo"),
    ).toEqual({ localDateIso: "2026-12-13", localHour: 1 });
  });

  it("skips the missing hour at the spring DST boundary", () => {
    expect(
      getLocalDateAndHour(
        new Date("2026-03-08T06:59:00.000Z"),
        "America/Toronto",
      ),
    ).toEqual({ localDateIso: "2026-03-08", localHour: 1 });

    expect(
      getLocalDateAndHour(
        new Date("2026-03-08T07:00:00.000Z"),
        "America/Toronto",
      ),
    ).toEqual({ localDateIso: "2026-03-08", localHour: 3 });
  });

  it("repeats the hour at the autumn DST boundary", () => {
    expect(
      getLocalDateAndHour(
        new Date("2026-11-01T05:30:00.000Z"),
        "America/Toronto",
      ).localHour,
    ).toBe(1);
    expect(
      getLocalDateAndHour(
        new Date("2026-11-01T06:30:00.000Z"),
        "America/Toronto",
      ).localHour,
    ).toBe(1);
  });

  it("returns hour 0 at midnight", () => {
    expect(
      getLocalDateAndHour(new Date("2026-12-12T00:30:00.000Z"), "UTC"),
    ).toEqual({ localDateIso: "2026-12-12", localHour: 0 });
  });

  it("falls back to UTC for an unusable timezone", () => {
    expect(
      getLocalDateAndHour(new Date("2026-12-12T16:30:00.000Z"), "Mars/Olympus"),
    ).toEqual({ localDateIso: "2026-12-12", localHour: 16 });
  });
});

describe("evaluateDueReminder", () => {
  it("returns null when reminders are disabled", () => {
    expect(
      evaluateDueReminder({
        periods: PERIODS,
        prefs: basePrefs({ enabled: false }),
        now: at("2026-11-23"),
      }),
    ).toBeNull();
  });

  it("stays quiet before the preferred local hour", () => {
    expect(
      evaluateDueReminder({
        periods: PERIODS,
        prefs: basePrefs(),
        now: at("2026-11-23", 11),
      }),
    ).toBeNull();
  });

  it("fires at exactly the preferred hour and after it", () => {
    expect(
      evaluateDueReminder({
        periods: PERIODS,
        prefs: basePrefs(),
        now: at("2026-11-23", 12),
      }),
    ).toEqual({ kind: "upcoming", windowKey: "2026-11-24" });

    expect(
      evaluateDueReminder({
        periods: PERIODS,
        prefs: basePrefs(),
        now: at("2026-11-23", 18),
      }),
    ).toEqual({ kind: "upcoming", windowKey: "2026-11-24" });
  });

  it("honors the user's saved timezone when reading the hour", () => {
    // 12:00 in Toronto is 17:00 UTC in December.
    expect(
      evaluateDueReminder({
        periods: PERIODS,
        prefs: basePrefs({ timezone: "America/Toronto" }),
        now: at("2026-11-23", 16),
      }),
    ).toBeNull();
    expect(
      evaluateDueReminder({
        periods: PERIODS,
        prefs: basePrefs({ timezone: "America/Toronto" }),
        now: at("2026-11-23", 17),
      }),
    ).toEqual({ kind: "upcoming", windowKey: "2026-11-24" });
  });

  it("suppresses everything while a period is ongoing", () => {
    const periods: ReminderPeriodForEngine[] = [
      ...PERIODS,
      { id: "p3", startDate: "2026-11-20", endDate: null },
    ];

    expect(
      evaluateDueReminder({
        periods,
        prefs: basePrefs(),
        now: at("2026-11-23"),
      }),
    ).toBeNull();
  });

  it("covers the upcoming lead window and stops outside it", () => {
    expect(
      evaluateDueReminder({
        periods: PERIODS,
        prefs: basePrefs({ upcomingLeadDays: 2 }),
        now: at("2026-11-24"),
      }),
    ).toEqual({ kind: "upcoming", windowKey: "2026-11-24" });

    expect(
      evaluateDueReminder({
        periods: PERIODS,
        prefs: basePrefs({ upcomingLeadDays: 2 }),
        now: at("2026-11-22"),
      }),
    ).toEqual({ kind: "upcoming", windowKey: "2026-11-24" });

    expect(
      evaluateDueReminder({
        periods: PERIODS,
        prefs: basePrefs({ upcomingLeadDays: 2 }),
        now: at("2026-11-21"),
      }),
    ).toBeNull();

    expect(
      evaluateDueReminder({
        periods: PERIODS,
        prefs: basePrefs({ upcomingLeadDays: 2, upcomingEnabled: false }),
        now: at("2026-11-22"),
      }),
    ).toBeNull();
  });

  it("deduplicates an upcoming window using its stored key", () => {
    expect(
      evaluateDueReminder({
        periods: PERIODS,
        prefs: basePrefs({ lastUpcomingWindowKey: "2026-11-24" }),
        now: at("2026-11-23"),
      }),
    ).toBeNull();
  });

  it("covers the late window from 2 to 14 days past the window end", () => {
    expect(
      evaluateDueReminder({
        periods: PERIODS,
        prefs: basePrefs(),
        now: at("2026-11-29"),
      }),
    ).toBeNull();

    expect(
      evaluateDueReminder({
        periods: PERIODS,
        prefs: basePrefs(),
        now: at("2026-11-30"),
      }),
    ).toEqual({ kind: "late", windowKey: "2026-11-28" });

    expect(
      evaluateDueReminder({
        periods: PERIODS,
        prefs: basePrefs(),
        now: at("2026-12-12"),
      }),
    ).toEqual({ kind: "late", windowKey: "2026-11-28" });

    expect(
      evaluateDueReminder({
        periods: PERIODS,
        prefs: basePrefs(),
        now: at("2026-12-13"),
      }),
    ).toBeNull();
  });

  it("deduplicates a late window and honors lateEnabled", () => {
    expect(
      evaluateDueReminder({
        periods: PERIODS,
        prefs: basePrefs({ lastLateWindowKey: "2026-11-28" }),
        now: at("2026-11-30"),
      }),
    ).toBeNull();

    expect(
      evaluateDueReminder({
        periods: PERIODS,
        prefs: basePrefs({ lateEnabled: false }),
        now: at("2026-11-30"),
      }),
    ).toBeNull();
  });

  it("returns null when there is not enough data to estimate", () => {
    expect(
      evaluateDueReminder({
        periods: [PERIODS[0]],
        prefs: basePrefs(),
        now: at("2026-11-23"),
      }),
    ).toBeNull();
  });
});

describe("buildPushPayload", () => {
  it("uses the exact discreet copy by default", () => {
    expect(buildPushPayload("upcoming", false)).toEqual({
      title: "OwnCycle",
      body: "You have a cycle check-in waiting. Open OwnCycle to view.",
      url: "/dashboard",
    });
    expect(buildPushPayload("late", false)).toEqual({
      title: "OwnCycle",
      body: "You have a cycle check-in waiting. Open OwnCycle to view.",
      url: "/dashboard",
    });
  });

  it("uses the exact date-free descriptive copy when opted in", () => {
    expect(buildPushPayload("upcoming", true)).toEqual({
      title: "OwnCycle",
      body: "Your estimated cycle window is coming up. Open OwnCycle to view.",
      url: "/dashboard",
    });
    expect(buildPushPayload("late", true)).toEqual({
      title: "OwnCycle",
      body: "A few days past your estimated window — open OwnCycle if you need to log.",
      url: "/dashboard",
    });
  });

  it("uses the same test copy in both modes", () => {
    expect(buildPushPayload("test", false)).toEqual({
      title: "OwnCycle",
      body: "Test notification received. Your reminders are ready.",
      url: "/account",
    });
    expect(buildPushPayload("test", true)).toEqual(
      buildPushPayload("test", false),
    );
  });

  it("never includes dates, flow levels, notes, or medical claims", () => {
    const payloads = [
      buildPushPayload("upcoming", false),
      buildPushPayload("late", false),
      buildPushPayload("upcoming", true),
      buildPushPayload("late", true),
      buildPushPayload("test", false),
      buildPushPayload("test", true),
    ];
    const forbidden = [
      "NO_FLOW",
      "LIGHT",
      "MEDIUM",
      "HEAVY",
      "fertility",
      "ovulation",
      "contraception",
      "birth control",
      "medical",
      "period",
      "private note",
    ];

    for (const payload of payloads) {
      const text = `${payload.title} ${payload.body}`;
      expect(text).not.toMatch(/\d/);
      expect(text).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/);
      for (const word of forbidden) {
        expect(text.toLowerCase()).not.toContain(word.toLowerCase());
      }
    }
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";

const dbMocks = vi.hoisted(() => ({ findUnique: vi.fn() }));

vi.mock("@/lib/db", () => ({
  db: { reminderPreferences: { findUnique: dbMocks.findUnique } },
}));

import {
  formatTodayInTimeZone,
  getUserTodayIso,
} from "@/features/cycles/user-today";

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

afterEach(() => {
  vi.useRealTimers();
  dbMocks.findUnique.mockReset();
});

describe("formatTodayInTimeZone", () => {
  it("answers with a different calendar day in Toronto than in UTC", () => {
    const instant = new Date("2026-12-13T03:30:00.000Z");

    expect(formatTodayInTimeZone("UTC", instant)).toBe("2026-12-13");
    expect(formatTodayInTimeZone("America/Toronto", instant)).toBe("2026-12-12");
  });

  it("rolls forward in a zone east of UTC", () => {
    const instant = new Date("2026-12-13T20:30:00.000Z");

    expect(formatTodayInTimeZone("Asia/Tokyo", instant)).toBe("2026-12-14");
    expect(formatTodayInTimeZone("UTC", instant)).toBe("2026-12-13");
  });

  it("falls back to UTC for a zone Intl refuses to resolve", () => {
    const instant = new Date("2026-12-13T03:30:00.000Z");

    expect(formatTodayInTimeZone("Not/AZone", instant)).toBe(
      formatTodayInTimeZone("UTC", instant),
    );
  });

  it("always answers in YYYY-MM-DD, including at a month and year boundary", () => {
    const instants = [
      new Date("2026-12-31T23:59:59.999Z"),
      new Date("2027-01-01T00:00:00.000Z"),
      new Date("2024-02-29T12:00:00.000Z"),
      new Date("2100-12-31T12:00:00.000Z"),
    ];
    const zones = [
      "UTC",
      "America/Toronto",
      "Asia/Tokyo",
      "Pacific/Kiritimati",
      "Etc/GMT+12",
    ];

    for (const zone of zones) {
      for (const instant of instants) {
        expect(formatTodayInTimeZone(zone, instant)).toMatch(ISO_DATE_PATTERN);
      }
    }
  });
});

describe("getUserTodayIso", () => {
  it("reads only the timezone column for the signed-in user", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T03:30:00.000Z"));
    dbMocks.findUnique.mockResolvedValue({ timezone: "America/Toronto" });

    const todayIso = await getUserTodayIso("user-1");

    expect(todayIso).toBe("2026-12-12");
    expect(dbMocks.findUnique).toHaveBeenCalledWith({
      where: { userId: "user-1" },
      select: { timezone: true },
    });
  });

  it("falls back to UTC when this user has no reminder row", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T03:30:00.000Z"));
    dbMocks.findUnique.mockResolvedValue(null);

    expect(await getUserTodayIso("user-2")).toBe("2026-12-13");
  });

  it("falls back to UTC when the stored zone is not a real IANA zone", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T03:30:00.000Z"));
    dbMocks.findUnique.mockResolvedValue({ timezone: "Not/AZone" });

    expect(await getUserTodayIso("user-3")).toBe("2026-12-13");
  });
});

import { describe, expect, it } from "vitest";
import {
  buildCalendarDayLabel,
  buildCalendarDayMap,
  getInitialCalendarMonth,
  type CalendarDayInfo,
  type CalendarPeriod,
} from "@/features/cycles/cycle-calendar";
import { MAX_PERIOD_DAYS } from "@/features/cycles/period-schemas";
import type { CycleEstimate } from "@/features/cycles/median";

function ongoing(
  startDate: string,
  days: CalendarPeriod["days"] = [],
  id = "period-ongoing",
): CalendarPeriod {
  return { id, startDate, endDate: null, days };
}

function closed(
  startDate: string,
  endDate: string,
  days: CalendarPeriod["days"] = [],
  id = "period-closed",
): CalendarPeriod {
  return { id, startDate, endDate, days };
}

function estimateWindow(
  windowStartDate: string,
  windowEndDate: string,
): CycleEstimate {
  return {
    expectedStartDate: windowStartDate,
    windowStartDate,
    windowEndDate,
    medianCycleLength: 28,
    halfWidthDays: 2,
    madDays: null,
    isAdaptiveWidth: false,
    basedOnCycles: 3,
  };
}

describe("buildCalendarDayMap ongoing periods", () => {
  it("paints nothing past the start when the browser date is earlier", () => {
    // A user in an earlier timezone, or a logged future-dated period.
    const dayMap = buildCalendarDayMap(
      [ongoing("2026-05-14", [{ date: "2026-05-16", flowLevel: "MEDIUM" }])],
      null,
      "2026-05-01",
    );

    expect([...dayMap.keys()].sort()).toEqual(["2026-05-14", "2026-05-16"]);
    expect(dayMap.get("2026-05-14")?.periodOngoing).toBe(true);
    // No reversed enumeration: nothing before the start date leaks in.
    expect([...dayMap.keys()].every((iso) => iso >= "2026-05-14")).toBe(true);
  });

  it("paints a single day when the browser date equals the start", () => {
    const dayMap = buildCalendarDayMap([ongoing("2026-05-14")], null, "2026-05-14");

    expect([...dayMap.keys()]).toEqual(["2026-05-14"]);
  });

  it("clamps a long-running ongoing period to MAX_PERIOD_DAYS", () => {
    const dayMap = buildCalendarDayMap([ongoing("2026-01-01")], null, "2026-06-01");
    const keys = [...dayMap.keys()].sort();

    expect(MAX_PERIOD_DAYS).toBe(60);
    expect(keys).toHaveLength(60);
    expect(keys[0]).toBe("2026-01-01");
    expect(keys[59]).toBe("2026-03-01");
    expect(dayMap.has("2026-03-02")).toBe(false);
  });

  it("includes the final capped day when today lands exactly on the cap", () => {
    const capped = buildCalendarDayMap([ongoing("2026-01-01")], null, "2026-03-01");
    const oneDayShort = buildCalendarDayMap(
      [ongoing("2026-01-01")],
      null,
      "2026-02-28",
    );

    expect(capped.size).toBe(60);
    expect(capped.has("2026-03-01")).toBe(true);
    expect(oneDayShort.size).toBe(59);
    expect(oneDayShort.has("2026-02-28")).toBe(true);
  });

  it("still paints logged flow days outside the capped window", () => {
    // Schema-valid rows cannot do this, but a stale row must not vanish.
    const dayMap = buildCalendarDayMap(
      [ongoing("2026-01-01", [{ date: "2026-04-20", flowLevel: "HEAVY" }])],
      null,
      "2026-01-10",
    );

    expect(dayMap.get("2026-04-20")?.flowLevel).toBe("HEAVY");
    expect(dayMap.size).toBe(11);
  });

  it("clamps the ongoing cap at 2100-12-31 instead of throwing", () => {
    // The cap itself (start + 59 days) lands in 2101, past the last day the app
    // represents, so the clamp stops at 2100-12-31.
    const dayMap = buildCalendarDayMap(
      [ongoing("2100-12-01")],
      null,
      "2100-12-31",
    );
    const keys = [...dayMap.keys()].sort();

    expect(keys[0]).toBe("2100-12-01");
    expect(keys[keys.length - 1]).toBe("2100-12-31");
    expect(keys).toHaveLength(31);
    expect(keys.every((iso) => iso <= "2100-12-31")).toBe(true);
  });
});

describe("buildCalendarDayMap closed periods", () => {
  it("paints a period that crosses the year boundary", () => {
    const dayMap = buildCalendarDayMap(
      [closed("2026-12-30", "2027-01-02")],
      null,
      null,
    );

    expect([...dayMap.keys()]).toEqual([
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);
  });

  it("paints a single-day period exactly once", () => {
    const dayMap = buildCalendarDayMap(
      [closed("2024-02-29", "2024-02-29")],
      null,
      null,
    );

    expect([...dayMap.keys()]).toEqual(["2024-02-29"]);
    expect(dayMap.get("2024-02-29")).toMatchObject({
      periodId: "period-closed",
      periodOngoing: false,
      estimated: false,
    });
  });

  it("falls back to the start date alone for an inverted range", () => {
    // The API and a DB check both block this; the map must not throw anyway.
    const dayMap = buildCalendarDayMap(
      [closed("2026-05-14", "2026-05-10")],
      null,
      null,
    );

    expect([...dayMap.keys()]).toEqual(["2026-05-14"]);
  });

  it("is independent of input order for non-overlapping periods", () => {
    const may = closed("2026-05-01", "2026-05-03", [], "period-may");
    const june = closed("2026-06-01", "2026-06-02", [], "period-june");

    const forward = buildCalendarDayMap([may, june], null, null);
    const backward = buildCalendarDayMap([june, may], null, null);

    expect([...forward.keys()].sort()).toEqual([...backward.keys()].sort());
    expect([...forward.entries()].sort()).toEqual([...backward.entries()].sort());
  });
});

describe("buildCalendarDayMap estimate interaction", () => {
  it("lets a logged period covering the whole window hide the estimate", () => {
    const dayMap = buildCalendarDayMap(
      [closed("2026-06-08", "2026-06-14")],
      estimateWindow("2026-06-09", "2026-06-13"),
      null,
    );

    expect(dayMap.size).toBe(7);
    expect([...dayMap.values()].some((info) => info.estimated)).toBe(false);
    expect(dayMap.get("2026-06-11")).toMatchObject({
      periodId: "period-closed",
      estimated: false,
    });
  });

  it("marks only the uncovered window days as estimated", () => {
    const dayMap = buildCalendarDayMap(
      [closed("2026-06-09", "2026-06-10")],
      estimateWindow("2026-06-09", "2026-06-13"),
      null,
    );

    expect(dayMap.get("2026-06-09")?.estimated).toBe(false);
    expect(dayMap.get("2026-06-10")?.estimated).toBe(false);
    expect(dayMap.get("2026-06-11")).toEqual({
      periodId: null,
      periodStartDate: null,
      periodEndDate: null,
      periodOngoing: false,
      flowLevel: null,
      estimated: true,
    });
    expect(dayMap.get("2026-06-12")?.estimated).toBe(true);
    expect(dayMap.get("2026-06-13")?.estimated).toBe(true);
    expect(dayMap.has("2026-06-14")).toBe(false);
  });

  it("does not let an ongoing period's future days overwrite the estimate", () => {
    const dayMap = buildCalendarDayMap(
      [ongoing("2026-06-20")],
      estimateWindow("2026-06-09", "2026-06-13"),
      "2026-06-25",
    );

    expect(dayMap.get("2026-06-11")?.estimated).toBe(true);
    expect(dayMap.get("2026-06-20")?.periodId).toBe("period-ongoing");
  });
});

describe("getInitialCalendarMonth boundaries", () => {
  it("anchors on the first of the month in UTC for extreme years", () => {
    expect(
      getInitialCalendarMonth(
        [closed("2100-12-05", "2100-12-08")],
        "2100-12-31",
      )?.toISOString(),
    ).toBe("2100-12-01T00:00:00.000Z");
    expect(
      getInitialCalendarMonth(
        [closed("2024-02-29", "2024-02-29")],
        null,
      )?.toISOString(),
    ).toBe("2024-02-01T00:00:00.000Z");
  });

  it("crosses a year boundary without drifting to the wrong month", () => {
    const decemberCycle = closed("2025-12-28", "2025-12-31");
    expect(
      getInitialCalendarMonth([decemberCycle], "2026-01-01")?.toISOString(),
    ).toBe("2026-01-01T00:00:00.000Z");
    expect(
      getInitialCalendarMonth([decemberCycle], "2025-12-27")?.toISOString(),
    ).toBe("2025-12-01T00:00:00.000Z");
  });

  it("returns null rather than throwing for an unparseable anchor", () => {
    // Defensive only: every stored date is validated, so this is unreachable
    // with real rows.
    expect(() =>
      getInitialCalendarMonth([closed("2026-02-31", "2026-03-01")], null),
    ).not.toThrow();
    expect(
      getInitialCalendarMonth([closed("2026-02-31", "2026-03-01")], null),
    ).toBeNull();
    expect(getInitialCalendarMonth([], null)).toBeNull();
  });

  it("ignores an unparseable today instead of shifting the month", () => {
    expect(
      getInitialCalendarMonth([closed("2026-05-14", "2026-05-17")], "2026-02-31")
        ?.toISOString(),
    ).toBe("2026-05-01T00:00:00.000Z");
  });

  it("picks the newest start date whatever order the periods arrive in", () => {
    const may = closed("2026-05-14", "2026-05-17", [], "period-may");
    const june = closed("2026-06-02", "2026-06-05", [], "period-june");

    expect(getInitialCalendarMonth([may, june], null)?.toISOString()).toBe(
      "2026-06-01T00:00:00.000Z",
    );
    expect(getInitialCalendarMonth([june, may], null)?.toISOString()).toBe(
      "2026-06-01T00:00:00.000Z",
    );
    // A December cycle next to a January one still anchors on December.
    expect(
      getInitialCalendarMonth(
        [
          closed("2025-12-28", "2025-12-31", [], "period-dec"),
          closed("2026-01-02", "2026-01-05", [], "period-jan"),
        ],
        null,
      )?.toISOString(),
    ).toBe("2026-01-01T00:00:00.000Z");
  });
});

describe("buildCalendarDayLabel precedence", () => {
  function info(overrides: Partial<CalendarDayInfo>): CalendarDayInfo {
    return {
      periodId: null,
      periodStartDate: null,
      periodEndDate: null,
      periodOngoing: false,
      flowLevel: null,
      estimated: false,
      ...overrides,
    };
  }

  it("announces flow before the estimate flag", () => {
    expect(
      buildCalendarDayLabel(
        "2026-05-14",
        info({ flowLevel: "LIGHT", estimated: true }),
      ),
    ).toBe("Thursday, May 14, light flow logged");
  });

  it("announces the estimate before the generic logged wording", () => {
    expect(
      buildCalendarDayLabel("2026-06-11", info({ estimated: true })),
    ).toBe("Thursday, June 11, estimated next period window");
  });

  it("announces a logged day with the default had-flow wording and a plain day", () => {
    expect(
      buildCalendarDayLabel("2026-05-16", info({ periodId: "period-1" })),
    ).toBe("Saturday, May 16, had flow logged");
    expect(buildCalendarDayLabel("2026-05-16", info({}))).toBe(
      "Saturday, May 16",
    );
    expect(buildCalendarDayLabel("2026-05-16", undefined)).toBe(
      "Saturday, May 16",
    );
  });

  it("announces an explicit NO_FLOW day differently from a plain day", () => {
    expect(
      buildCalendarDayLabel("2026-05-16", info({ flowLevel: "NO_FLOW" })),
    ).toBe("Saturday, May 16, no flow logged");
    // No periodId and no flow: nothing was logged here at all.
    expect(buildCalendarDayLabel("2026-05-16", info({ flowLevel: null }))).toBe(
      "Saturday, May 16",
    );
  });

  it("echoes an unparseable date instead of throwing", () => {
    expect(buildCalendarDayLabel("2026-02-31", undefined)).toBe("2026-02-31");
    expect(buildCalendarDayLabel("2026-02-31", info({ estimated: true }))).toBe(
      "2026-02-31, estimated next period window",
    );
  });
});

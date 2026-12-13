import { describe, expect, it } from "vitest";
import {
  buildCalendarDayLabel,
  buildCalendarDayMap,
  flowFillClasses,
  getInitialCalendarMonth,
  type CalendarPeriod,
} from "@/features/cycles/cycle-calendar";
import {
  addIsoDays,
  diffIsoDays,
  diffIsoDaysInclusive,
  formatUtcMonthDay,
} from "@/features/cycles/dates";
import type { CycleEstimate } from "@/features/cycles/median";

function closedPeriod(): CalendarPeriod {
  return {
    id: "period-1",
    startDate: "2026-05-14",
    endDate: "2026-05-17",
    days: [
      { date: "2026-05-14", flowLevel: "MEDIUM" },
      { date: "2026-05-15", flowLevel: "HEAVY" },
      { date: "2026-05-16", flowLevel: null },
    ],
  };
}

function estimateWindow(): CycleEstimate {
  return {
    expectedStartDate: "2026-06-11",
    windowStartDate: "2026-06-09",
    windowEndDate: "2026-06-13",
    medianCycleLength: 28,
    halfWidthDays: 2,
    madDays: null,
    isAdaptiveWidth: false,
    basedOnCycles: 3,
  };
}

describe("ISO date arithmetic helpers", () => {
  it("counts elapsed days between two start dates", () => {
    expect(diffIsoDays("2026-01-01", "2026-01-29")).toBe(28);
    expect(diffIsoDays("2026-01-29", "2026-01-01")).toBe(-28);
    expect(diffIsoDays("2026-01-01", "2026-01-01")).toBe(0);
    expect(diffIsoDays("2024-02-28", "2024-03-01")).toBe(2);
    expect(diffIsoDaysInclusive("2026-01-01", "2026-01-29")).toBe(29);
  });

  it("shifts whole days across month, year, and leap boundaries", () => {
    expect(addIsoDays("2026-01-01", 28)).toBe("2026-01-29");
    expect(addIsoDays("2026-01-01", -1)).toBe("2025-12-31");
    expect(addIsoDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(addIsoDays("2026-02-28", 1)).toBe("2026-03-01");
  });

  it("throws a RangeError instead of leaving the supported year window", () => {
    expect(() => addIsoDays("1899-12-31", 0)).toThrow(RangeError);
    expect(() => addIsoDays("2100-12-31", 1)).toThrow(RangeError);
    expect(() => addIsoDays("2026-02-31", 0)).toThrow(RangeError);
    expect(() => addIsoDays("2026-01-01", 1.5)).toThrow(RangeError);
  });

  it("formats a UTC month and day", () => {
    expect(formatUtcMonthDay("2026-05-14")).toBe("May 14");
    expect(formatUtcMonthDay("2026-12-01")).toBe("Dec 1");
  });
});

describe("buildCalendarDayMap", () => {
  it("paints every day of a closed period with its logged flow level", () => {
    const dayMap = buildCalendarDayMap([closedPeriod()], null, null);

    expect([...dayMap.keys()]).toEqual([
      "2026-05-14",
      "2026-05-15",
      "2026-05-16",
      "2026-05-17",
    ]);
    expect(dayMap.get("2026-05-14")).toMatchObject({
      periodId: "period-1",
      periodStartDate: "2026-05-14",
      periodEndDate: "2026-05-17",
      periodOngoing: false,
      flowLevel: "MEDIUM",
      estimated: false,
    });
    expect(dayMap.get("2026-05-15")?.flowLevel).toBe("HEAVY");
    expect(dayMap.get("2026-05-16")?.flowLevel).toBeNull();
    expect(dayMap.get("2026-05-17")?.flowLevel).toBeNull();
  });

  it("leaves an ongoing period unpainted past its start before hydration", () => {
    const ongoing: CalendarPeriod = {
      id: "period-2",
      startDate: "2026-05-14",
      endDate: null,
      days: [{ date: "2026-05-15", flowLevel: "LIGHT" }],
    };

    const dayMap = buildCalendarDayMap([ongoing], null, null);

    expect([...dayMap.keys()]).toEqual(["2026-05-14", "2026-05-15"]);
    expect(dayMap.get("2026-05-14")?.periodOngoing).toBe(true);
    expect(dayMap.get("2026-05-15")?.flowLevel).toBe("LIGHT");
  });

  it("paints an ongoing period through the browser today", () => {
    const ongoing: CalendarPeriod = {
      id: "period-2",
      startDate: "2026-05-14",
      endDate: null,
      days: [],
    };

    const dayMap = buildCalendarDayMap([ongoing], null, "2026-05-17");

    expect([...dayMap.keys()]).toEqual([
      "2026-05-14",
      "2026-05-15",
      "2026-05-16",
      "2026-05-17",
    ]);
  });

  it("never paints an ongoing period past the 60-day API cap", () => {
    const ongoing: CalendarPeriod = {
      id: "period-2",
      startDate: "2026-01-01",
      endDate: null,
      days: [],
    };

    const dayMap = buildCalendarDayMap([ongoing], null, "2026-12-31");

    expect(dayMap.size).toBe(60);
    expect(dayMap.has("2026-03-01")).toBe(true);
    expect(dayMap.has("2026-03-02")).toBe(false);
  });

  it("ignores a browser today that is before the ongoing start", () => {
    const ongoing: CalendarPeriod = {
      id: "period-2",
      startDate: "2026-05-14",
      endDate: null,
      days: [],
    };

    const dayMap = buildCalendarDayMap([ongoing], null, "2026-05-01");

    expect([...dayMap.keys()]).toEqual(["2026-05-14"]);
  });

  it("marks the estimated window without claiming it was logged", () => {
    const dayMap = buildCalendarDayMap([], estimateWindow(), null);

    expect([...dayMap.keys()]).toEqual([
      "2026-06-09",
      "2026-06-10",
      "2026-06-11",
      "2026-06-12",
      "2026-06-13",
    ]);
    expect(dayMap.get("2026-06-11")).toMatchObject({
      periodId: null,
      flowLevel: null,
      estimated: true,
    });
  });

  it("lets a logged day win over the estimated window", () => {
    const overlapping: CalendarPeriod = {
      id: "period-3",
      startDate: "2026-06-10",
      endDate: "2026-06-12",
      days: [{ date: "2026-06-10", flowLevel: "HEAVY" }],
    };

    const dayMap = buildCalendarDayMap([overlapping], estimateWindow(), null);

    expect(dayMap.get("2026-06-10")).toMatchObject({
      periodId: "period-3",
      flowLevel: "HEAVY",
      estimated: false,
    });
    expect(dayMap.get("2026-06-09")?.estimated).toBe(true);
    expect(dayMap.get("2026-06-13")?.estimated).toBe(true);
  });

  it("keeps an explicit NO_FLOW day apart from the default had-flow day", () => {
    const withNoFlow: CalendarPeriod = {
      id: "period-4",
      startDate: "2026-05-14",
      endDate: "2026-05-15",
      days: [{ date: "2026-05-15", flowLevel: "NO_FLOW" }],
    };

    const dayMap = buildCalendarDayMap([withNoFlow], null, null);

    expect(dayMap.get("2026-05-14")?.flowLevel).toBeNull();
    expect(dayMap.get("2026-05-15")?.flowLevel).toBe("NO_FLOW");
  });
});

describe("getInitialCalendarMonth", () => {
  it("opens on today's month once today reaches the newest logged cycle", () => {
    expect(
      getInitialCalendarMonth([closedPeriod()], "2026-07-04")?.toISOString(),
    ).toBe("2026-07-01T00:00:00.000Z");
    // Today on the newest start date itself counts as having reached it.
    expect(
      getInitialCalendarMonth([closedPeriod()], "2026-05-14")?.toISOString(),
    ).toBe("2026-05-01T00:00:00.000Z");
  });

  it("falls back to the newest cycle's month when today is earlier", () => {
    expect(
      getInitialCalendarMonth([closedPeriod()], "2026-04-30")?.toISOString(),
    ).toBe("2026-05-01T00:00:00.000Z");
  });

  it("returns null only when there is no cycle and no today", () => {
    expect(getInitialCalendarMonth([], null)).toBeNull();
  });

  it("opens on today's month when nothing is logged yet", () => {
    expect(
      getInitialCalendarMonth([], "2026-05-14")?.toISOString(),
    ).toBe("2026-05-01T00:00:00.000Z");
  });
});

describe("buildCalendarDayLabel", () => {
  it("announces the date alone when nothing was logged", () => {
    expect(buildCalendarDayLabel("2026-05-14", undefined)).toBe(
      "Thursday, May 14",
    );
  });

  it("announces the logged flow level", () => {
    expect(
      buildCalendarDayLabel("2026-05-14", {
        periodId: "period-1",
        periodStartDate: "2026-05-14",
        periodEndDate: "2026-05-17",
        periodOngoing: false,
        flowLevel: "HEAVY",
        estimated: false,
      }),
    ).toBe("Thursday, May 14, heavy flow logged");
  });

  it("announces a logged day with the default had-flow wording and an estimated day", () => {
    expect(
      buildCalendarDayLabel("2026-05-16", {
        periodId: "period-1",
        periodStartDate: "2026-05-14",
        periodEndDate: "2026-05-17",
        periodOngoing: false,
        flowLevel: null,
        estimated: false,
      }),
    ).toBe("Saturday, May 16, had flow logged");

    expect(
      buildCalendarDayLabel("2026-06-11", {
        periodId: null,
        periodStartDate: null,
        periodEndDate: null,
        periodOngoing: false,
        flowLevel: null,
        estimated: true,
      }),
    ).toBe("Thursday, June 11, estimated next period window");
  });

  it("announces NO_FLOW as no flow, never as a flow level name", () => {
    expect(
      buildCalendarDayLabel("2026-05-16", {
        periodId: "period-1",
        periodStartDate: "2026-05-14",
        periodEndDate: "2026-05-17",
        periodOngoing: false,
        flowLevel: "NO_FLOW",
        estimated: false,
      }),
    ).toBe("Saturday, May 16, no flow logged");
  });
});

describe("flowFillClasses", () => {
  it("maps every flow tone onto the Apple Health red gradient", () => {
    expect(flowFillClasses("NO_FLOW")).toContain("border-dashed");
    expect(flowFillClasses("NO_FLOW")).toContain("bg-flow-none-bg");
    expect(flowFillClasses("LIGHT")).toContain("bg-flow-light-bg");
    expect(flowFillClasses("MEDIUM")).toContain("bg-flow-medium-bg");
    expect(flowFillClasses("HEAVY")).toContain("bg-flow-heavy-bg");
  });

  it("treats a null (had flow) day as the warm default red", () => {
    expect(flowFillClasses(null)).toContain("bg-flow-had-bg");
    expect(flowFillClasses(null)).toContain("text-flow-had-ink");
    expect(flowFillClasses(null)).not.toContain("border-dashed");
  });
});

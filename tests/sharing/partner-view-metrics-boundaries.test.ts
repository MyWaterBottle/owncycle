import { describe, expect, it } from "vitest";
import {
  buildPartnerCalendarDayMap,
  computePartnerTimingVisual,
} from "@/features/sharing/partner-view-metrics";

const TIMING = {
  inPeriod: false,
  estimate: {
    windowStartDate: "2026-12-20",
    windowEndDate: "2026-12-24",
    basedOnCycles: 3,
  },
} as const;

describe("computePartnerTimingVisual boundaries", () => {
  it("treats the day before the window as upcoming, never in-window", () => {
    const visual = computePartnerTimingVisual(TIMING, "2026-12-19");
    expect(visual.state).toBe("upcoming");
    expect(visual.daysCount).toBe(1);
  });

  it("treats the window start and end as inside the window", () => {
    expect(computePartnerTimingVisual(TIMING, "2026-12-20").state).toBe(
      "in_window",
    );
    expect(computePartnerTimingVisual(TIMING, "2026-12-24").state).toBe(
      "in_window",
    );
  });

  it("treats the day after the window as past the window", () => {
    const visual = computePartnerTimingVisual(TIMING, "2026-12-25");
    expect(visual.state).toBe("past_window");
    expect(visual.daysCount).toBe(1);
  });

  it("handles a single-day window", () => {
    const single = computePartnerTimingVisual(
      {
        inPeriod: false,
        estimate: {
          windowStartDate: "2026-12-20",
          windowEndDate: "2026-12-20",
          basedOnCycles: 2,
        },
      },
      "2026-12-20",
    );

    expect(single.state).toBe("in_window");
    expect(single.daysCount).toBe(1);
    expect(single.progress).toBe(1);
  });

  it("rejects a reversed window instead of rendering nonsense maths", () => {
    const visual = computePartnerTimingVisual(
      {
        inPeriod: false,
        estimate: {
          windowStartDate: "2026-12-24",
          windowEndDate: "2026-12-20",
          basedOnCycles: 2,
        },
      },
      "2026-12-22",
    );

    expect(visual.state).toBe("no_estimate");
    expect(visual.rangeLabel).toBeNull();
  });

  it("rejects impossible calendar dates", () => {
    const visual = computePartnerTimingVisual(
      {
        inPeriod: false,
        estimate: {
          windowStartDate: "2026-02-31",
          windowEndDate: "2026-03-04",
          basedOnCycles: 2,
        },
      },
      "2026-03-01",
    );

    expect(visual.state).toBe("no_estimate");
  });

  it("ignores a malformed today string", () => {
    const visual = computePartnerTimingVisual(TIMING, "not-a-date");
    expect(visual.state).toBe("upcoming");
    expect(visual.daysCount).toBeNull();
  });

  it("reports an ongoing period even when no estimate exists", () => {
    const visual = computePartnerTimingVisual(
      { inPeriod: true, estimate: null },
      "2026-12-02",
    );

    expect(visual.state).toBe("in_period");
    expect(visual.rangeLabel).toBeNull();
  });

  it("clamps progress between 0 and 1 for every state", () => {
    const samples = [
      "2026-12-19",
      "2026-12-20",
      "2026-12-22",
      "2026-12-24",
      "2026-12-31",
      null,
    ];

    for (const today of samples) {
      const visual = computePartnerTimingVisual(TIMING, today);
      expect(visual.progress).toBeGreaterThanOrEqual(0);
      expect(visual.progress).toBeLessThanOrEqual(1);
    }
  });
});

describe("buildPartnerCalendarDayMap boundaries", () => {
  it("treats an inverted shared range as a single day", () => {
    const dayMap = buildPartnerCalendarDayMap(
      [{ startDate: "2026-12-05", endDate: "2026-12-01" }],
      null,
      false,
      "2026-12-06",
    );

    expect([...dayMap.keys()]).toEqual(["2026-12-05"]);
  });

  it("does not paint an ongoing period whose start is in the future", () => {
    const dayMap = buildPartnerCalendarDayMap(
      [{ startDate: "2026-12-20", endDate: null }],
      null,
      false,
      "2026-12-01",
    );

    // Only the shared start date is known; the future tail is never guessed.
    expect([...dayMap.keys()]).toEqual(["2026-12-20"]);
  });

  it("keeps flow marks inside an ongoing period without a shared end", () => {
    const dayMap = buildPartnerCalendarDayMap(
      [
        {
          startDate: "2026-12-01",
          endDate: null,
          days: [{ date: "2026-12-02", flowLevel: "MEDIUM" }],
        },
      ],
      null,
      true,
      "2026-12-03",
    );

    expect(dayMap.get("2026-12-02")?.flowLevel).toBe("MEDIUM");
    expect(dayMap.get("2026-12-03")?.flowLevel).toBeNull();
  });

  it("ignores a malformed flow day date", () => {
    const dayMap = buildPartnerCalendarDayMap(
      [
        {
          startDate: "2026-12-01",
          endDate: "2026-12-02",
          days: [{ date: "2026-02-31", flowLevel: "HEAVY" }],
        },
      ],
      null,
      true,
      "2026-12-03",
    );

    expect([...dayMap.keys()].sort()).toEqual(["2026-12-01", "2026-12-02"]);
  });

  it("stops an ongoing period at the supported calendar limit", () => {
    const dayMap = buildPartnerCalendarDayMap(
      [{ startDate: "2100-12-30", endDate: null }],
      null,
      false,
      "2100-12-31",
    );

    expect(dayMap.has("2100-12-30")).toBe(true);
    expect(dayMap.has("2100-12-31")).toBe(true);
  });
});

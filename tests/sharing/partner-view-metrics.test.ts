import { describe, expect, it } from "vitest";
import type { PartnerDetailPeriodDto } from "@/features/sharing/partner";
import {
  buildPartnerCalendarDayMap,
  computePartnerTimingVisual,
  getPartnerCalendarInitialMonth,
  type PartnerEstimateRange,
} from "@/features/sharing/partner-view-metrics";

const TIMING = {
  inPeriod: false,
  estimate: {
    windowStartDate: "2026-12-20",
    windowEndDate: "2026-12-24",
    basedOnCycles: 3,
  },
} as const;

const ESTIMATE: PartnerEstimateRange = {
  windowStartDate: "2026-12-20",
  windowEndDate: "2026-12-24",
};

describe("computePartnerTimingVisual", () => {
  it("reports an ongoing period without inventing a day count", () => {
    const visual = computePartnerTimingVisual(
      { ...TIMING, inPeriod: true },
      "2026-12-02",
    );

    expect(visual.state).toBe("in_period");
    expect(visual.daysCount).toBeNull();
    expect(visual.progress).toBe(0.5);
    expect(visual.rangeLabel).toBe("Dec 20 – Dec 24");
  });

  it("counts the days until the estimated window opens", () => {
    const visual = computePartnerTimingVisual(TIMING, "2026-12-19");

    expect(visual.state).toBe("upcoming");
    expect(visual.daysCount).toBe(1);
    expect(visual.progress).toBe(0);
    expect(visual.rangeLabel).toBe("Dec 20 – Dec 24");
  });

  it("counts days inside the window and tracks progress across it", () => {
    const first = computePartnerTimingVisual(TIMING, "2026-12-20");
    expect(first.state).toBe("in_window");
    expect(first.daysCount).toBe(1);
    expect(first.progress).toBeCloseTo(0.2);

    const last = computePartnerTimingVisual(TIMING, "2026-12-24");
    expect(last.state).toBe("in_window");
    expect(last.daysCount).toBe(5);
    expect(last.progress).toBeCloseTo(1);
  });

  it("counts days past the window once it has closed", () => {
    const visual = computePartnerTimingVisual(TIMING, "2026-12-27");

    expect(visual.state).toBe("past_window");
    expect(visual.daysCount).toBe(3);
    expect(visual.progress).toBe(1);
  });

  it("returns no_estimate when the owner shares no window", () => {
    const visual = computePartnerTimingVisual(
      { inPeriod: false, estimate: null },
      "2026-12-02",
    );

    expect(visual.state).toBe("no_estimate");
    expect(visual.daysCount).toBeNull();
    expect(visual.progress).toBe(0);
    expect(visual.rangeLabel).toBeNull();
  });

  it("returns no_estimate when no timing was shared at all", () => {
    expect(computePartnerTimingVisual(undefined, "2026-12-02").state).toBe(
      "no_estimate",
    );
    expect(computePartnerTimingVisual(null, null).state).toBe("no_estimate");
  });

  it("keeps the pre-hydration paint neutral when today is unknown", () => {
    const visual = computePartnerTimingVisual(TIMING, null);

    expect(visual.state).toBe("upcoming");
    expect(visual.daysCount).toBeNull();
    expect(visual.progress).toBe(0);
    expect(visual.rangeLabel).toBe("Dec 20 – Dec 24");
  });
});

describe("buildPartnerCalendarDayMap", () => {
  const PERIODS: PartnerDetailPeriodDto[] = [
    {
      startDate: "2026-12-01",
      endDate: "2026-12-03",
      days: [
        { date: "2026-12-01", flowLevel: null },
        { date: "2026-12-02", flowLevel: "HEAVY" },
        { date: "2026-12-03", flowLevel: "LIGHT" },
      ],
    },
    { startDate: "2026-11-01", endDate: null },
  ];

  it("maps shared date ranges without any flow data", () => {
    const dayMap = buildPartnerCalendarDayMap(
      PERIODS,
      null,
      false,
      "2026-11-05",
    );

    expect([...dayMap.keys()].sort()).toEqual([
      "2026-11-01",
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
      "2026-11-05",
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
    ]);
    for (const info of dayMap.values()) {
      expect(info.flowLevel).toBeNull();
      expect(info.estimated).toBe(false);
    }
  });

  it("attaches flow levels only when flow is shared", () => {
    const withFlow = buildPartnerCalendarDayMap(
      PERIODS,
      null,
      true,
      "2026-11-05",
    );
    expect(withFlow.get("2026-12-02")?.flowLevel).toBe("HEAVY");
    expect(withFlow.get("2026-12-03")?.flowLevel).toBe("LIGHT");
    expect(withFlow.get("2026-12-01")?.flowLevel).toBeNull();

    const withoutFlow = buildPartnerCalendarDayMap(
      PERIODS,
      null,
      false,
      "2026-11-05",
    );
    expect(withoutFlow.get("2026-12-02")?.flowLevel).toBeNull();
  });

  it("paints the estimated window only when an estimate exists", () => {
    const withEstimate = buildPartnerCalendarDayMap(
      PERIODS,
      ESTIMATE,
      false,
      "2026-11-05",
    );
    expect(withEstimate.get("2026-12-20")).toEqual({
      flowLevel: null,
      estimated: true,
    });
    expect(withEstimate.get("2026-12-24")?.estimated).toBe(true);

    const withoutEstimate = buildPartnerCalendarDayMap(
      PERIODS,
      null,
      false,
      "2026-11-05",
    );
    expect(withoutEstimate.has("2026-12-20")).toBe(false);
    expect([...withoutEstimate.values()].some((info) => info.estimated)).toBe(
      false,
    );
  });

  it("never lets the estimate overwrite a logged day", () => {
    const overlapping = buildPartnerCalendarDayMap(
      [{ startDate: "2026-12-21", endDate: "2026-12-22" }],
      ESTIMATE,
      false,
      "2026-12-01",
    );

    expect(overlapping.get("2026-12-21")).toEqual({
      flowLevel: null,
      estimated: false,
    });
    expect(overlapping.get("2026-12-20")?.estimated).toBe(true);
  });

  it("caps an ongoing period at the 60-day limit when today is far past", () => {
    const dayMap = buildPartnerCalendarDayMap(
      [{ startDate: "2026-11-01", endDate: null }],
      null,
      false,
      "2027-06-01",
    );

    expect(dayMap.has("2026-11-01")).toBe(true);
    expect(dayMap.has("2026-12-30")).toBe(true);
    expect(dayMap.has("2026-12-31")).toBe(false);
  });

  it("paints only the start date of an ongoing period before hydration", () => {
    const dayMap = buildPartnerCalendarDayMap(
      [{ startDate: "2026-11-01", endDate: null }],
      null,
      false,
      null,
    );

    expect([...dayMap.keys()]).toEqual(["2026-11-01"]);
  });

  it("ignores flow-only periods because no dates were shared", () => {
    const dayMap = buildPartnerCalendarDayMap(
      [{ days: [{ flowLevel: "HEAVY" }, { flowLevel: "LIGHT" }] }],
      null,
      true,
      "2026-12-02",
    );

    expect(dayMap.size).toBe(0);
  });

  it("ignores malformed dates instead of throwing", () => {
    const dayMap = buildPartnerCalendarDayMap(
      [{ startDate: "2026-02-31", endDate: "2026-03-02" }],
      null,
      false,
      "2026-12-02",
    );

    expect(dayMap.size).toBe(0);
  });

  it("stores no day numbers, ids or gap flags", () => {
    const dayMap = buildPartnerCalendarDayMap(
      PERIODS,
      ESTIMATE,
      true,
      "2026-11-05",
    );
    const payload = JSON.stringify([...dayMap.entries()]);

    expect(payload).not.toContain("dayNumber");
    expect(payload).not.toContain("dayOffset");
    expect(payload).not.toContain("startDate");
    expect(payload).not.toContain("periodId");
    for (const key of dayMap.keys()) {
      expect(key).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});

describe("getPartnerCalendarInitialMonth", () => {
  it("opens on the newest shared cycle before hydration", () => {
    const month = getPartnerCalendarInitialMonth(
      [{ startDate: "2026-11-01" }, { startDate: "2026-12-01" }],
      null,
    );

    expect(month?.toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });

  it("opens on the viewer's month once today is known", () => {
    const month = getPartnerCalendarInitialMonth(
      [{ startDate: "2026-11-01" }],
      "2026-12-12",
    );

    expect(month?.toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });

  it("stays on the newest cycle when today is older than it", () => {
    const month = getPartnerCalendarInitialMonth(
      [{ startDate: "2026-12-01" }],
      "2026-11-12",
    );

    expect(month?.toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });

  it("returns null with nothing to anchor on", () => {
    expect(getPartnerCalendarInitialMonth([], null)).toBeNull();
    expect(
      getPartnerCalendarInitialMonth([{ startDate: "2026-02-31" }], null),
    ).toBeNull();
  });
});

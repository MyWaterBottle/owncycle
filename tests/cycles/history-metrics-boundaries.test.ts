import { describe, expect, it } from "vitest";
import {
  buildRhythmBars,
  computeHistoryInsights,
  extractHistoryYears,
  filterHistoryPeriods,
  groupPeriodsByYear,
} from "@/features/cycles/history-metrics";
import { addIsoDays } from "@/features/cycles/dates";
import type {
  CycleEstimate,
  CycleEstimateResult,
  CycleGap,
} from "@/features/cycles/median";
import type { PeriodSummaryDto } from "@/features/cycles/periods";

function period(
  overrides: Pick<PeriodSummaryDto, "id" | "startDate"> &
    Partial<PeriodSummaryDto>,
): PeriodSummaryDto {
  return {
    endDate: null,
    days: [],
    hasPrivateNote: false,
    includeLongGap: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function gap(
  overrides: Pick<CycleGap, "fromPeriodId" | "toPeriodId" | "days"> &
    Partial<CycleGap>,
): CycleGap {
  return {
    fromStartDate: "2026-01-01",
    toStartDate: "2026-01-29",
    isLongGap: false,
    includedByOverride: false,
    usedInEstimate: false,
    ...overrides,
  };
}

function estimate(overrides: Partial<CycleEstimate> = {}): CycleEstimate {
  return {
    expectedStartDate: "2026-03-26",
    windowStartDate: "2026-03-24",
    windowEndDate: "2026-03-28",
    medianCycleLength: 28,
    halfWidthDays: 2,
    madDays: null,
    isAdaptiveWidth: false,
    basedOnCycles: 3,
    ...overrides,
  };
}

function result(
  overrides: Partial<CycleEstimateResult> = {},
): CycleEstimateResult {
  return {
    estimate: estimate(),
    gaps: [],
    excludedLongGaps: [],
    overriddenLongGaps: [],
    ...overrides,
  };
}

describe("history metrics boundaries", () => {
  it("handles empty inputs without inventing data", () => {
    expect(extractHistoryYears([])).toEqual([]);
    expect(groupPeriodsByYear([])).toEqual([]);
    expect(
      filterHistoryPeriods([], [], {
        year: "ALL",
        heavyOnly: false,
        noteOnly: false,
        longGapOnly: false,
      }),
    ).toEqual([]);
    expect(buildRhythmBars([], result({ estimate: null })).bars).toEqual([]);
  });

  it("keeps the median cycle null when the estimate is missing", () => {
    const insights = computeHistoryInsights(
      [period({ id: "p1", startDate: "2026-01-01" })],
      result({
        estimate: null,
        gaps: [gap({ fromPeriodId: "p1", toPeriodId: "p2", days: 26 })],
      }),
    );

    expect(insights.medianCycleLength).toBeNull();
    expect(insights.cycleSpreadDays).toBeNull();
    expect(insights.shortestCycleDays).toBe(26);
    expect(insights.longestCycleDays).toBe(26);
  });

  it("counts an ongoing cycle in the log but not in the typical period", () => {
    const insights = computeHistoryInsights(
      [
        period({ id: "p1", startDate: "2026-01-01", endDate: "2026-01-05" }),
        period({ id: "p2", startDate: "2026-01-29" }),
      ],
      result({ estimate: null }),
    );

    expect(insights.loggedCount).toBe(2);
    expect(insights.typicalPeriodLength).toBe(5);
  });

  it("prefers the more common heavy day over the earlier one", () => {
    const heavy = (dayDate: string) => ({ date: dayDate, flowLevel: "HEAVY" as const });
    const insights = computeHistoryInsights(
      [
        period({
          id: "p1",
          startDate: "2026-01-01",
          endDate: "2026-01-06",
          days: [heavy("2026-01-02"), heavy("2026-01-04")],
        }),
        period({
          id: "p2",
          startDate: "2026-01-29",
          endDate: "2026-02-03",
          days: [heavy("2026-01-30"), heavy("2026-02-01")],
        }),
        period({
          id: "p3",
          startDate: "2026-02-26",
          endDate: "2026-03-03",
          days: [heavy("2026-03-01")],
        }),
      ],
      result({ estimate: null }),
    );

    expect(insights.commonHeavyDay).toEqual({ dayNumber: 4, cycleCount: 3 });
  });

  it("falls back to the 35-day scale floor with no estimate or gaps", () => {
    const chart = buildRhythmBars(
      [period({ id: "p1", startDate: "2026-01-01", endDate: "2026-01-05" })],
      result({ estimate: null }),
    );

    expect(chart.scaleMaxDays).toBe(35);
    expect(chart.medianCycleLength).toBeNull();
  });

  it("treats a gap exactly at the scale ceiling as uncapped", () => {
    const chart = buildRhythmBars(
      [
        period({ id: "p1", startDate: "2026-01-01", endDate: "2026-01-05" }),
        period({ id: "p2", startDate: "2026-02-06", endDate: "2026-02-10" }),
      ],
      result({
        gaps: [gap({ fromPeriodId: "p1", toPeriodId: "p2", days: 36 })],
      }),
    );

    expect(chart.scaleMaxDays).toBe(36);
    expect(chart.bars.find((bar) => bar.periodId === "p1")?.isCapped).toBe(
      false,
    );
  });

  it("defaults to at most 12 bars", () => {
    const periods = Array.from({ length: 15 }, (_, index) =>
      period({
        id: `p${index}`,
        startDate: addIsoDays("2025-01-01", index * 28),
        endDate: addIsoDays("2025-01-01", index * 28 + 4),
      }),
    );

    expect(buildRhythmBars(periods, result({ estimate: null })).bars).toHaveLength(
      12,
    );
  });

  it("does not mutate or reorder the caller's period list", () => {
    const periods = [
      period({ id: "old", startDate: "2026-01-01", endDate: "2026-01-05" }),
      period({ id: "new", startDate: "2026-03-01", endDate: "2026-03-05" }),
    ];
    const before = periods.map((p) => p.id);

    const chart = buildRhythmBars(periods, result({ estimate: null }));

    expect(chart.bars.map((bar) => bar.periodId)).toEqual(["new", "old"]);
    expect(periods.map((p) => p.id)).toEqual(before);
  });

  it("returns no bars for a zero or negative limit", () => {
    const periods = [
      period({ id: "p1", startDate: "2026-01-01", endDate: "2026-01-05" }),
    ];

    expect(buildRhythmBars(periods, result(), 0).bars).toEqual([]);
    expect(buildRhythmBars(periods, result(), -3).bars).toEqual([]);
  });

  it("keeps filtering and grouping pure", () => {
    const periods = [
      period({ id: "p1", startDate: "2026-01-01", endDate: "2026-01-05" }),
      period({ id: "p2", startDate: "2025-12-01", endDate: "2025-12-05" }),
    ];
    const before = periods.map((p) => p.id);

    const filtered = filterHistoryPeriods(periods, [], {
      year: "ALL",
      heavyOnly: false,
      noteOnly: false,
      longGapOnly: false,
    });

    expect(filtered).not.toBe(periods);
    expect(filtered).toEqual(periods);
    expect(periods.map((p) => p.id)).toEqual(before);
    expect(groupPeriodsByYear(periods).map((group) => group.year)).toEqual([
      "2026",
      "2025",
    ]);
  });
});

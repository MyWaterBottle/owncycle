import { describe, expect, it } from "vitest";
import type { CycleEstimate, CycleEstimateResult, CycleGap } from "@/features/cycles/median";
import { estimateNextCycle } from "@/features/cycles/median";
import {
  buildRhythmBars,
  computeHistoryInsights,
  extractHistoryYears,
  filterHistoryPeriods,
  groupPeriodsByYear,
} from "@/features/cycles/history-metrics";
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

describe("computeHistoryInsights", () => {
  it("reports nulls and a zero count with no cycles", () => {
    expect(computeHistoryInsights([], result({ estimate: null }))).toEqual({
      loggedCount: 0,
      medianCycleLength: null,
      typicalPeriodLength: null,
      cycleSpreadDays: null,
      shortestCycleDays: null,
      longestCycleDays: null,
      commonHeavyDay: null,
    });
  });

  it("handles one ongoing cycle without inventing a period length", () => {
    const insights = computeHistoryInsights(
      [period({ id: "p1", startDate: "2026-03-01" })],
      result({ estimate: null }),
    );

    expect(insights.loggedCount).toBe(1);
    expect(insights.typicalPeriodLength).toBeNull();
    expect(insights.medianCycleLength).toBeNull();
    expect(insights.shortestCycleDays).toBeNull();
    expect(insights.longestCycleDays).toBeNull();
  });

  it("stays consistent with the estimate for multiple logged cycles", () => {
    const periods = [
      period({ id: "p1", startDate: "2026-01-01", endDate: "2026-01-05" }),
      period({ id: "p2", startDate: "2026-01-29", endDate: "2026-02-02" }),
      period({ id: "p3", startDate: "2026-02-26", endDate: "2026-03-02" }),
    ];
    const estimateResult = estimateNextCycle(periods);

    const insights = computeHistoryInsights(periods, estimateResult);

    expect(insights.loggedCount).toBe(3);
    expect(insights.medianCycleLength).toBe(28);
    expect(insights.typicalPeriodLength).toBe(5);
    expect(insights.cycleSpreadDays).toBe(2);
    expect(insights.shortestCycleDays).toBe(28);
    expect(insights.longestCycleDays).toBe(28);
  });

  it("reads the median cycle length off the estimate, not the raw gaps", () => {
    const periods = [
      period({ id: "p1", startDate: "2026-01-01", endDate: "2026-01-05" }),
    ];
    const insights = computeHistoryInsights(
      periods,
      result({
        estimate: estimate({ medianCycleLength: 31 }),
        gaps: [gap({ fromPeriodId: "p1", toPeriodId: "p2", days: 28 })],
      }),
    );

    expect(insights.medianCycleLength).toBe(31);
    expect(insights.shortestCycleDays).toBe(28);
  });

  it("preserves an exact .5 median period length", () => {
    const insights = computeHistoryInsights(
      [
        period({ id: "p1", startDate: "2026-01-01", endDate: "2026-01-04" }),
        period({ id: "p2", startDate: "2026-01-29", endDate: "2026-02-02" }),
      ],
      result({ estimate: null }),
    );

    expect(insights.typicalPeriodLength).toBe(4.5);
  });

  it("ignores excluded long gaps but keeps overridden ones in the range", () => {
    const periods = [
      period({ id: "a", startDate: "2026-01-01", endDate: "2026-01-05" }),
      period({ id: "b", startDate: "2026-01-29", endDate: "2026-02-02" }),
      period({ id: "c", startDate: "2026-04-29", endDate: "2026-05-03" }),
      period({ id: "d", startDate: "2026-06-13", endDate: "2026-06-17" }),
    ];
    const insights = computeHistoryInsights(
      periods,
      result({
        gaps: [
          gap({ fromPeriodId: "a", toPeriodId: "b", days: 28 }),
          gap({
            fromPeriodId: "b",
            toPeriodId: "c",
            days: 90,
            isLongGap: true,
          }),
          gap({
            fromPeriodId: "c",
            toPeriodId: "d",
            days: 45,
            isLongGap: true,
            includedByOverride: true,
          }),
        ],
      }),
    );

    expect(insights.shortestCycleDays).toBe(28);
    expect(insights.longestCycleDays).toBe(45);
  });

  it("includes an overridden long gap in the longest cycle", () => {
    const insights = computeHistoryInsights(
      [],
      result({
        gaps: [
          gap({
            fromPeriodId: "b",
            toPeriodId: "c",
            days: 90,
            isLongGap: true,
            includedByOverride: true,
          }),
        ],
      }),
    );

    expect(insights.shortestCycleDays).toBe(90);
    expect(insights.longestCycleDays).toBe(90);
  });

  it("reports the common heavy day once two cycles agree", () => {
    const insights = computeHistoryInsights(
      [
        period({
          id: "p1",
          startDate: "2026-01-01",
          endDate: "2026-01-05",
          days: [{ date: "2026-01-02", flowLevel: "HEAVY" }],
        }),
        period({
          id: "p2",
          startDate: "2026-01-29",
          endDate: "2026-02-02",
          days: [{ date: "2026-01-30", flowLevel: "HEAVY" }],
        }),
      ],
      result({ estimate: null }),
    );

    expect(insights.commonHeavyDay).toEqual({ dayNumber: 2, cycleCount: 2 });
  });

  it("keeps the common heavy day null below two cycles", () => {
    const insights = computeHistoryInsights(
      [
        period({
          id: "p1",
          startDate: "2026-01-01",
          endDate: "2026-01-05",
          days: [{ date: "2026-01-02", flowLevel: "HEAVY" }],
        }),
        period({
          id: "p2",
          startDate: "2026-01-29",
          endDate: "2026-02-02",
          days: [{ date: "2026-01-30", flowLevel: "MEDIUM" }],
        }),
      ],
      result({ estimate: null }),
    );

    expect(insights.commonHeavyDay).toBeNull();
  });

  it("breaks a tie towards the earliest day number", () => {
    const insights = computeHistoryInsights(
      [
        period({
          id: "p1",
          startDate: "2026-01-01",
          endDate: "2026-01-06",
          days: [
            { date: "2026-01-02", flowLevel: "HEAVY" },
            { date: "2026-01-04", flowLevel: "HEAVY" },
          ],
        }),
        period({
          id: "p2",
          startDate: "2026-01-29",
          endDate: "2026-02-03",
          days: [
            { date: "2026-01-30", flowLevel: "HEAVY" },
            { date: "2026-02-01", flowLevel: "HEAVY" },
          ],
        }),
      ],
      result({ estimate: null }),
    );

    expect(insights.commonHeavyDay).toEqual({ dayNumber: 2, cycleCount: 2 });
  });

  it("counts a repeated heavy row for the same cycle only once", () => {
    const insights = computeHistoryInsights(
      [
        period({
          id: "p1",
          startDate: "2026-01-01",
          endDate: "2026-01-05",
          days: [
            { date: "2026-01-02", flowLevel: "HEAVY" },
            { date: "2026-01-02", flowLevel: "HEAVY" },
          ],
        }),
      ],
      result({ estimate: null }),
    );

    expect(insights.commonHeavyDay).toBeNull();
  });

  it("ignores heavy days that fall before the period start", () => {
    const insights = computeHistoryInsights(
      [
        period({
          id: "p1",
          startDate: "2026-01-01",
          endDate: "2026-01-05",
          days: [
            { date: "2025-12-31", flowLevel: "HEAVY" },
            { date: "2025-12-30", flowLevel: "HEAVY" },
          ],
        }),
        period({
          id: "p2",
          startDate: "2026-01-29",
          endDate: "2026-02-02",
          days: [{ date: "2026-01-28", flowLevel: "HEAVY" }],
        }),
      ],
      result({ estimate: null }),
    );

    expect(insights.commonHeavyDay).toBeNull();
  });
});

describe("buildRhythmBars", () => {
  it("orders bars newest first and respects maxBars", () => {
    const chart = buildRhythmBars(
      [
        period({ id: "jan", startDate: "2026-01-01", endDate: "2026-01-05" }),
        period({ id: "mar", startDate: "2026-03-01", endDate: "2026-03-05" }),
        period({ id: "feb", startDate: "2026-02-01", endDate: "2026-02-05" }),
      ],
      result(),
      2,
    );

    expect(chart.bars.map((bar) => bar.periodId)).toEqual(["mar", "feb"]);
  });

  it("matches the outgoing gap to the period that started it", () => {
    const chart = buildRhythmBars(
      [
        period({ id: "p1", startDate: "2026-01-01", endDate: "2026-01-05" }),
        period({ id: "p2", startDate: "2026-01-29", endDate: "2026-02-02" }),
      ],
      result({
        gaps: [
          gap({
            fromPeriodId: "p1",
            toPeriodId: "p2",
            days: 28,
            fromStartDate: "2026-01-01",
            toStartDate: "2026-01-29",
          }),
        ],
      }),
    );

    const byId = new Map(chart.bars.map((bar) => [bar.periodId, bar]));
    expect(byId.get("p1")?.cycleGapDays).toBe(28);
    expect(byId.get("p2")?.cycleGapDays).toBeNull();
    expect(byId.get("p2")?.isOngoing).toBe(false);
  });

  it("caps an outlier gap at the scale ceiling instead of crushing the bars", () => {
    const chart = buildRhythmBars(
      [
        period({ id: "p1", startDate: "2026-01-01", endDate: "2026-01-05" }),
        period({ id: "p2", startDate: "2026-03-20", endDate: "2026-03-24" }),
      ],
      result({
        gaps: [
          gap({
            fromPeriodId: "p1",
            toPeriodId: "p2",
            days: 78,
            isLongGap: true,
            includedByOverride: true,
          }),
        ],
      }),
    );

    expect(chart.scaleMaxDays).toBe(60);
    expect(chart.bars.find((bar) => bar.periodId === "p1")?.isCapped).toBe(
      true,
    );
  });

  it("lets an excluded long gap leave the scale untouched", () => {
    const chart = buildRhythmBars(
      [
        period({ id: "p1", startDate: "2026-01-01", endDate: "2026-01-05" }),
        period({ id: "p2", startDate: "2026-04-20", endDate: "2026-04-24" }),
      ],
      result({
        estimate: estimate({ medianCycleLength: 28 }),
        gaps: [
          gap({
            fromPeriodId: "p1",
            toPeriodId: "p2",
            days: 109,
            isLongGap: true,
          }),
        ],
      }),
    );

    expect(chart.scaleMaxDays).toBe(36);
    expect(chart.bars.find((bar) => bar.periodId === "p1")?.isLongGap).toBe(
      true,
    );
  });

  it("describes an ongoing cycle without a period length", () => {
    const chart = buildRhythmBars(
      [
        period({
          id: "open",
          startDate: "2026-03-01",
          days: [{ date: "2026-03-02", flowLevel: "HEAVY" }],
          hasPrivateNote: true,
        }),
      ],
      result({ estimate: null }),
    );

    expect(chart.bars).toHaveLength(1);
    expect(chart.bars[0]).toMatchObject({
      periodId: "open",
      isOngoing: true,
      periodLengthDays: null,
      cycleGapDays: null,
      isCapped: false,
      heavyDaysCount: 1,
      hasPrivateNote: true,
    });
  });

  it("counts heavy days and reports a closed period length inclusively", () => {
    const chart = buildRhythmBars(
      [
        period({
          id: "p1",
          startDate: "2026-01-01",
          endDate: "2026-01-04",
          days: [
            { date: "2026-01-01", flowLevel: "HEAVY" },
            { date: "2026-01-02", flowLevel: "HEAVY" },
            { date: "2026-01-03", flowLevel: "MEDIUM" },
          ],
        }),
      ],
      result(),
    );

    expect(chart.bars[0].periodLengthDays).toBe(4);
    expect(chart.bars[0].heavyDaysCount).toBe(2);
  });
});

describe("extractHistoryYears", () => {
  it("lists unique years newest first", () => {
    expect(
      extractHistoryYears([
        period({ id: "a", startDate: "2026-05-01" }),
        period({ id: "b", startDate: "2025-12-31" }),
        period({ id: "c", startDate: "2026-01-01" }),
      ]),
    ).toEqual(["2026", "2025"]);
  });
});

describe("filterHistoryPeriods", () => {
  const periods = [
    period({
      id: "a",
      startDate: "2026-03-01",
      endDate: "2026-03-05",
      days: [{ date: "2026-03-02", flowLevel: "HEAVY" }],
      hasPrivateNote: true,
    }),
    period({
      id: "b",
      startDate: "2026-02-01",
      endDate: "2026-02-05",
      days: [{ date: "2026-02-02", flowLevel: "LIGHT" }],
    }),
    period({ id: "c", startDate: "2025-11-01", endDate: "2025-11-04" }),
  ];
  const gaps = [
    gap({ fromPeriodId: "c", toPeriodId: "a", days: 120, isLongGap: true }),
  ];

  const noFilters = {
    year: "ALL",
    heavyOnly: false,
    noteOnly: false,
    longGapOnly: false,
  };

  it("returns everything when no filter is active", () => {
    expect(
      filterHistoryPeriods(periods, gaps, noFilters).map((p) => p.id),
    ).toEqual(["a", "b", "c"]);
  });

  it("filters by year", () => {
    expect(
      filterHistoryPeriods(periods, gaps, {
        ...noFilters,
        year: "2026",
      }).map((p) => p.id),
    ).toEqual(["a", "b"]);
  });

  it("filters by heavy flow, private note, and long gaps together", () => {
    expect(
      filterHistoryPeriods(periods, gaps, {
        year: "2026",
        heavyOnly: true,
        noteOnly: true,
        longGapOnly: true,
      }).map((p) => p.id),
    ).toEqual(["a"]);
  });

  it("returns an empty list when the filters cannot agree", () => {
    expect(
      filterHistoryPeriods(periods, gaps, {
        year: "2025",
        heavyOnly: true,
        noteOnly: false,
        longGapOnly: false,
      }),
    ).toEqual([]);
  });
});

describe("groupPeriodsByYear", () => {
  it("keeps input order inside each year and sorts years newest first", () => {
    const groups = groupPeriodsByYear([
      period({ id: "a", startDate: "2025-11-01" }),
      period({ id: "b", startDate: "2026-05-01" }),
      period({ id: "c", startDate: "2026-01-01" }),
    ]);

    expect(groups.map((group) => group.year)).toEqual(["2026", "2025"]);
    expect(groups[0].periods.map((p) => p.id)).toEqual(["b", "c"]);
    expect(groups[1].periods.map((p) => p.id)).toEqual(["a"]);
  });
});

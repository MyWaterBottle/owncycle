import { describe, expect, it } from "vitest";
import {
  addIsoDays,
  diffIsoDays,
  diffIsoDaysInclusive,
} from "@/features/cycles/dates";
import {
  computeCycleStats,
  computeHomeCycleStatus,
  computeHomeNudge,
  PAST_WINDOW_NUDGE_MAX_DAYS,
  UPCOMING_WINDOW_NUDGE_MAX_DAYS,
} from "@/features/cycles/home-metrics";
import type { CycleEstimate, CycleEstimateResult } from "@/features/cycles/median";
import { MAX_PERIOD_DAYS } from "@/features/cycles/period-schemas";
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

function result(estimate: CycleEstimate | null): CycleEstimateResult {
  return {
    estimate,
    gaps: [],
    excludedLongGaps: [],
    overriddenLongGaps: [],
  };
}

const windowEstimate: CycleEstimate = {
  expectedStartDate: "2026-03-01",
  windowStartDate: "2026-02-27",
  windowEndDate: "2026-03-03",
  medianCycleLength: 28,
  halfWidthDays: 2,
  madDays: 1,
  isAdaptiveWidth: true,
  basedOnCycles: 4,
};

describe("home metrics edge cases", () => {
  it("keeps the typical length median on an odd number of periods", () => {
    const stats = computeCycleStats(
      [
        period({ id: "a", startDate: "2026-01-01", endDate: "2026-01-03" }),
        period({ id: "b", startDate: "2026-02-01", endDate: "2026-02-06" }),
        period({ id: "c", startDate: "2026-03-01", endDate: "2026-03-10" }),
      ],
      result(windowEstimate),
    );

    // 3, 6 and 10 inclusive days: the middle value wins.
    expect(stats.typicalPeriodLength).toBe(6);
  });

  it("handles a single day period and the MAX_PERIOD_DAYS cap", () => {
    const start = "2026-01-01";
    const stats = computeCycleStats(
      [
        period({ id: "single", startDate: start, endDate: start }),
        period({
          id: "longest",
          startDate: "2026-06-01",
          endDate: addIsoDays("2026-06-01", MAX_PERIOD_DAYS - 1),
        }),
      ],
      result(windowEstimate),
    );

    expect(stats.typicalPeriodLength).toBe(
      (1 + MAX_PERIOD_DAYS) / 2,
    );
  });

  it("treats the exact window edges as inside the window", () => {
    const latest = period({
      id: "latest",
      startDate: "2026-02-01",
      endDate: "2026-02-05",
    });

    const firstDay = computeHomeCycleStatus(
      [latest],
      result(windowEstimate),
      windowEstimate.windowStartDate,
    );
    const lastDay = computeHomeCycleStatus(
      [latest],
      result(windowEstimate),
      windowEstimate.windowEndDate,
    );
    const dayBefore = computeHomeCycleStatus(
      [latest],
      result(windowEstimate),
      addIsoDays(windowEstimate.windowStartDate, -1),
    );

    expect(firstDay.kind === "between" && firstDay.windowState).toBe(
      "in_window",
    );
    expect(lastDay.kind === "between" && lastDay.windowState).toBe("in_window");
    expect(dayBefore.kind === "between" && dayBefore.windowState).toBe(
      "upcoming",
    );
  });

  it("counts a 1-day countdown as an upcoming nudge, not zero", () => {
    const latest = period({
      id: "latest",
      startDate: "2026-02-01",
      endDate: "2026-02-05",
    });
    const today = addIsoDays(windowEstimate.windowStartDate, -1);

    const status = computeHomeCycleStatus(
      [latest],
      result(windowEstimate),
      today,
    );

    expect(computeHomeNudge(status, result(windowEstimate))).toMatchObject({
      kind: "upcoming_window",
      daysUntilWindowStart: 1,
    });
  });

  it("stays quiet when the browser date is unknown", () => {
    const latest = period({
      id: "latest",
      startDate: "2026-02-01",
      endDate: "2026-02-05",
    });

    const status = computeHomeCycleStatus(
      [latest],
      result(windowEstimate),
      null,
    );

    expect(status.kind).toBe("between");
    expect(computeHomeNudge(status, result(windowEstimate))).toBeNull();
  });

  it("uses the documented nudge limits", () => {
    expect(UPCOMING_WINDOW_NUDGE_MAX_DAYS).toBe(5);
    expect(PAST_WINDOW_NUDGE_MAX_DAYS).toBe(30);
  });

  it("never nudges past the documented limit even years later", () => {
    const latest = period({
      id: "latest",
      startDate: "2026-02-01",
      endDate: "2026-02-05",
    });
    const wayLater = addIsoDays(
      windowEstimate.windowEndDate,
      PAST_WINDOW_NUDGE_MAX_DAYS + 200,
    );

    const status = computeHomeCycleStatus(
      [latest],
      result(windowEstimate),
      wayLater,
    );

    expect(computeHomeNudge(status, result(windowEstimate))).toBeNull();
  });

  it("does not count a cycle day before the latest start date", () => {
    const latest = period({
      id: "latest",
      startDate: "2026-02-01",
      endDate: "2026-02-05",
    });

    const status = computeHomeCycleStatus(
      [latest],
      result(windowEstimate),
      "2026-01-25",
    );

    if (status.kind !== "between") throw new Error("unreachable");
    expect(status.cycleDay).toBeNull();
    expect(status.arcProgress).toBe(0);
    expect(status.windowState).toBe("upcoming");
  });

  it("clamps the arc when the median cycle length is zero", () => {
    const latest = period({
      id: "latest",
      startDate: "2026-02-01",
      endDate: "2026-02-05",
    });
    const zeroMedian = { ...windowEstimate, medianCycleLength: 0 };

    const status = computeHomeCycleStatus(
      [latest],
      result(zeroMedian),
      "2026-02-10",
    );

    expect(status.kind === "between" && status.arcProgress).toBe(0);
  });

  it("keeps the day count honest across a leap day and a year boundary", () => {
    const startDate = "2024-02-28";
    const ongoing = period({ id: "leap", startDate });

    const status = computeHomeCycleStatus(
      [ongoing],
      result(null),
      "2024-03-01",
    );

    if (status.kind !== "ongoing") throw new Error("unreachable");
    // 28 Feb, 29 Feb, 1 Mar.
    expect(status.dayOfPeriod).toBe(3);
    expect(diffIsoDaysInclusive(startDate, "2024-03-01")).toBe(3);
  });

  it("measures a past window across a year boundary", () => {
    const latest = period({
      id: "latest",
      startDate: "2026-12-20",
      endDate: "2026-12-24",
    });
    const estimate: CycleEstimate = {
      expectedStartDate: "2027-01-17",
      windowStartDate: "2027-01-15",
      windowEndDate: "2027-01-19",
      medianCycleLength: 28,
      halfWidthDays: 2,
      madDays: null,
      isAdaptiveWidth: false,
      basedOnCycles: 2,
    };

    const status = computeHomeCycleStatus(
      [latest],
      result(estimate),
      "2027-01-24",
    );

    if (status.kind !== "between") throw new Error("unreachable");
    expect(status.daysPastWindowEnd).toBe(
      diffIsoDays("2027-01-19", "2027-01-24"),
    );
    expect(computeHomeNudge(status, result(estimate))).toMatchObject({
      kind: "past_window",
      daysPastWindowEnd: 5,
    });
  });
});

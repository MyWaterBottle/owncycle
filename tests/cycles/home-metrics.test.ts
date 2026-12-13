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

function estimate(overrides: Partial<CycleEstimate> = {}): CycleEstimate {
  return {
    expectedStartDate: "2026-12-20",
    windowStartDate: "2026-12-18",
    windowEndDate: "2026-12-22",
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

const CLOSED_FIVE_DAY = period({
  id: "closed-1",
  startDate: "2026-11-01",
  endDate: "2026-11-05",
});

describe("computeCycleStats", () => {
  it("reports zeroes and nulls with no cycles", () => {
    expect(computeCycleStats([], result({ estimate: null }))).toEqual({
      loggedCount: 0,
      medianCycleLength: null,
      typicalPeriodLength: null,
    });
  });

  it("reads the median cycle length off the estimate", () => {
    const stats = computeCycleStats([CLOSED_FIVE_DAY], result());
    expect(stats.medianCycleLength).toBe(28);
    expect(stats.loggedCount).toBe(1);
  });

  it("leaves the median cycle null when there is no estimate", () => {
    const stats = computeCycleStats(
      [CLOSED_FIVE_DAY],
      result({ estimate: null }),
    );
    expect(stats.medianCycleLength).toBeNull();
  });

  it("uses only completed periods for the typical length median", () => {
    const ongoing = period({ id: "open-1", startDate: "2026-12-01" });
    const stats = computeCycleStats(
      [
        CLOSED_FIVE_DAY,
        period({ id: "closed-2", startDate: "2026-10-01", endDate: "2026-10-03" }),
        period({ id: "closed-3", startDate: "2026-09-01", endDate: "2026-09-07" }),
        ongoing,
      ],
      result(),
    );

    // 5, 3 and 7 inclusive days: the median is 5, and the open period is ignored.
    expect(stats.typicalPeriodLength).toBe(5);
    expect(stats.loggedCount).toBe(4);
  });

  it("averages the middle two lengths for an even number of periods", () => {
    const stats = computeCycleStats(
      [
        period({ id: "p-1", startDate: "2026-10-01", endDate: "2026-10-04" }),
        period({ id: "p-2", startDate: "2026-09-01", endDate: "2026-09-05" }),
      ],
      result(),
    );

    expect(diffIsoDaysInclusive("2026-10-01", "2026-10-04")).toBe(4);
    expect(stats.typicalPeriodLength).toBe(4.5);
  });
});

describe("computeHomeCycleStatus", () => {
  it("is empty with no periods", () => {
    expect(computeHomeCycleStatus([], result(), "2026-12-13").kind).toBe(
      "empty",
    );
  });

  it("reports an ongoing period with day count and today's flow", () => {
    const ongoing = period({
      id: "open-1",
      startDate: "2026-12-01",
      days: [{ date: "2026-12-04", flowLevel: "HEAVY" }],
    });

    const status = computeHomeCycleStatus(
      [CLOSED_FIVE_DAY, ongoing],
      result(),
      "2026-12-04",
    );

    expect(status).toMatchObject({
      kind: "ongoing",
      periodId: "open-1",
      startDate: "2026-12-01",
      dayOfPeriod: 4,
      todayFlowLevel: "HEAVY",
      canLogTodayFlow: true,
      typicalPeriodLength: 5,
    });
    if (status.kind !== "ongoing") throw new Error("unreachable");
    expect(status.arcProgress).toBeCloseTo(4 / 5);
  });

  it("defaults today's flow to null when no day row exists", () => {
    const ongoing = period({ id: "open-1", startDate: "2026-12-01" });

    const status = computeHomeCycleStatus([ongoing], result(), "2026-12-02");

    if (status.kind !== "ongoing") throw new Error("unreachable");
    expect(status.todayFlowLevel).toBeNull();
    // No completed period yet, so the ring falls back to 5 days.
    expect(status.typicalPeriodLength).toBeNull();
    expect(status.arcProgress).toBeCloseTo(2 / 5);
  });

  it("is neutral before the browser date is known", () => {
    const ongoing = period({ id: "open-1", startDate: "2026-12-01" });

    const status = computeHomeCycleStatus([ongoing], result(), null);

    if (status.kind !== "ongoing") throw new Error("unreachable");
    expect(status.dayOfPeriod).toBeNull();
    expect(status.todayFlowLevel).toBeNull();
    expect(status.canLogTodayFlow).toBe(false);
    expect(status.arcProgress).toBe(0);
  });

  it("refuses flow logging before the period starts", () => {
    const ongoing = period({ id: "open-1", startDate: "2026-12-05" });

    const status = computeHomeCycleStatus([ongoing], result(), "2026-12-01");

    if (status.kind !== "ongoing") throw new Error("unreachable");
    expect(status.dayOfPeriod).toBeNull();
    expect(status.canLogTodayFlow).toBe(false);
  });

  it("prefers the ongoing period over the estimate", () => {
    const ongoing = period({ id: "open-1", startDate: "2026-12-01" });

    const status = computeHomeCycleStatus(
      [CLOSED_FIVE_DAY, ongoing],
      result(),
      "2026-12-19",
    );

    expect(status.kind).toBe("ongoing");
  });

  it("reports an upcoming window with a countdown and cycle day", () => {
    const latest = period({
      id: "closed-2",
      startDate: "2026-11-20",
      endDate: "2026-11-24",
    });

    const status = computeHomeCycleStatus(
      [latest, CLOSED_FIVE_DAY],
      result(),
      "2026-12-13",
    );

    if (status.kind !== "between") throw new Error("unreachable");
    expect(status.latestStartDate).toBe("2026-11-20");
    expect(status.cycleDay).toBe(diffIsoDaysInclusive("2026-11-20", "2026-12-13"));
    expect(status.daysUntilWindowStart).toBe(
      diffIsoDays("2026-12-13", "2026-12-18"),
    );
    expect(status.daysPastWindowEnd).toBeNull();
    expect(status.windowState).toBe("upcoming");
    expect(status.estimate.windowStartDate).toBe("2026-12-18");
    expect(status.arcProgress).toBeCloseTo(
      diffIsoDays("2026-11-20", "2026-12-13") / 28,
    );
  });

  it("reports an open window on the first and last estimated day", () => {
    const latest = period({
      id: "closed-2",
      startDate: "2026-11-20",
      endDate: "2026-11-24",
    });

    for (const today of ["2026-12-18", "2026-12-22"]) {
      const status = computeHomeCycleStatus([latest], result(), today);
      if (status.kind !== "between") throw new Error("unreachable");
      expect(status.windowState).toBe("in_window");
      expect(status.daysUntilWindowStart).toBeNull();
      expect(status.daysPastWindowEnd).toBeNull();
    }
  });

  it("reports how far past the window today is", () => {
    const latest = period({
      id: "closed-2",
      startDate: "2026-11-20",
      endDate: "2026-11-24",
    });

    const status = computeHomeCycleStatus(
      [latest],
      result(),
      "2026-12-25",
    );

    if (status.kind !== "between") throw new Error("unreachable");
    expect(status.windowState).toBe("past_window");
    expect(status.daysPastWindowEnd).toBe(
      diffIsoDays("2026-12-22", "2026-12-25"),
    );
    expect(status.daysUntilWindowStart).toBeNull();
    expect(status.arcProgress).toBe(1);
  });

  it("reports needs_more_data until a median exists", () => {
    const latest = period({
      id: "closed-2",
      startDate: "2026-11-20",
      endDate: "2026-11-24",
    });

    const status = computeHomeCycleStatus(
      [latest],
      result({ estimate: null }),
      "2026-11-25",
    );

    if (status.kind !== "needs_more_data") throw new Error("unreachable");
    expect(status.latestStartDate).toBe("2026-11-20");
    expect(status.cycleDay).toBe(diffIsoDaysInclusive("2026-11-20", "2026-11-25"));
  });

  it("leaves the window state null before the browser date is known", () => {
    const latest = period({
      id: "closed-2",
      startDate: "2026-11-20",
      endDate: "2026-11-24",
    });

    const status = computeHomeCycleStatus([latest], result(), null);

    if (status.kind !== "between") throw new Error("unreachable");
    expect(status.cycleDay).toBeNull();
    expect(status.windowState).toBeNull();
    expect(status.daysUntilWindowStart).toBeNull();
    expect(status.daysPastWindowEnd).toBeNull();
    expect(status.arcProgress).toBe(0);
  });

  it("allows flow logging through the MAX_PERIOD_DAYS boundary only", () => {
    const startDate = "2026-12-01";
    const ongoing = period({ id: "open-1", startDate });

    const lastAllowed = addIsoDays(startDate, MAX_PERIOD_DAYS - 1);
    const oneDayTooFar = addIsoDays(startDate, MAX_PERIOD_DAYS);

    const allowed = computeHomeCycleStatus([ongoing], result(), lastAllowed);
    const refused = computeHomeCycleStatus([ongoing], result(), oneDayTooFar);

    if (allowed.kind !== "ongoing" || refused.kind !== "ongoing") {
      throw new Error("unreachable");
    }
    expect(allowed.canLogTodayFlow).toBe(true);
    expect(allowed.dayOfPeriod).toBe(MAX_PERIOD_DAYS);
    expect(refused.canLogTodayFlow).toBe(false);
    expect(refused.dayOfPeriod).toBe(MAX_PERIOD_DAYS + 1);
  });
});

describe("computeHomeNudge", () => {
  const latest = period({
      id: "closed-2",
      startDate: "2026-11-20",
      endDate: "2026-11-24",
    });

  it("nudges 1 to 5 days before the window starts", () => {
    for (const daysBefore of [1, 3, 5]) {
      const today = addIsoDays("2026-12-18", -daysBefore);
      const status = computeHomeCycleStatus([latest], result(), today);
      expect(computeHomeNudge(status, result())).toMatchObject({
        kind: "upcoming_window",
        daysUntilWindowStart: daysBefore,
      });
    }
  });

  it("stays quiet further out than five days", () => {
    const status = computeHomeCycleStatus([latest], result(), "2026-12-12");
    expect(status.kind === "between" && status.daysUntilWindowStart).toBe(6);
    expect(computeHomeNudge(status, result())).toBeNull();
  });

  it("nudges while the window is open", () => {
    const status = computeHomeCycleStatus([latest], result(), "2026-12-19");
    expect(computeHomeNudge(status, result())).toMatchObject({
      kind: "in_window",
      windowStartDate: "2026-12-18",
      windowEndDate: "2026-12-22",
    });
  });

  it("nudges up to 30 days past the window, then stops", () => {
    const within = computeHomeCycleStatus([latest], result(), "2027-01-21");
    const beyond = computeHomeCycleStatus([latest], result(), "2027-01-22");

    expect(computeHomeNudge(within, result())).toMatchObject({
      kind: "past_window",
      daysPastWindowEnd: 30,
    });
    expect(computeHomeNudge(beyond, result())).toBeNull();
  });

  it("asks about a skipped gap before anything else", () => {
    const skipped = {
      periodId: "closed-2",
      fromStartDate: "2026-09-01",
      toStartDate: "2026-11-20",
      days: 80,
    };
    const withGap = result({ excludedLongGaps: [skipped] });
    const status = computeHomeCycleStatus([latest], withGap, "2026-12-19");

    expect(computeHomeNudge(status, withGap)).toEqual({
      kind: "skipped_gap",
      gap: skipped,
    });
  });

  it("stays quiet while a period is open and with no estimate", () => {
    const ongoing = computeHomeCycleStatus(
      [period({ id: "open-1", startDate: "2026-12-01" })],
      result(),
      "2026-12-19",
    );
    const noEstimate = computeHomeCycleStatus(
      [latest],
      result({ estimate: null }),
      "2026-12-19",
    );

    expect(computeHomeNudge(ongoing, result())).toBeNull();
    expect(computeHomeNudge(noEstimate, result({ estimate: null }))).toBeNull();
  });
});

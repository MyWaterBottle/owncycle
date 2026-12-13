import { describe, expect, it } from "vitest";
import {
  estimateNextCycle,
  LONG_GAP_MEDIAN_MULTIPLIER,
  LONG_GAP_MIN_DAYS,
  MAX_ESTIMATE_HALF_WIDTH_DAYS,
  MAX_RECENT_CYCLES,
  medianCycleLength,
  MIN_ESTIMATE_HALF_WIDTH_DAYS,
  type CyclePeriodForEstimate,
} from "@/features/cycles/median";
import { addIsoDays } from "@/features/cycles/dates";

const BASE = "2026-01-01";

/**
 * Builds start dates from explicit gaps so every assertion is readable without
 * hand-adding days. `gaps[i]` is the start-to-start distance to period i+1.
 */
function startsFromGaps(gaps: readonly number[], initial = BASE): string[] {
  const starts = [initial];
  let current = initial;
  for (const gap of gaps) {
    current = addIsoDays(current, gap);
    starts.push(current);
  }
  return starts;
}

/**
 * `overrideDates` lists the *to* start dates whose gap the owner confirmed, so a
 * test can point at one specific gap no matter how the list is ordered.
 */
function periodsFromGaps(
  gaps: readonly number[],
  overrideDates: readonly string[] = [],
  initial = BASE,
): CyclePeriodForEstimate[] {
  const overrides = new Set(overrideDates);
  return startsFromGaps(gaps, initial).map((startDate) => ({
    id: `period-${startDate}`,
    startDate,
    endDate: null,
    includeLongGap: overrides.has(startDate),
  }));
}

function gapByDays<T extends { days: number }>(
  gaps: readonly T[],
  days: number,
): T | undefined {
  return gaps.find((gap) => gap.days === days);
}

describe("medianCycleLength ordering and volume", () => {
  it("returns null for empty, single, and all-duplicate input", () => {
    expect(medianCycleLength([])).toBeNull();
    expect(medianCycleLength(["2026-01-01"])).toBeNull();
    expect(medianCycleLength(["2026-01-01", "2026-01-01", "2026-01-01"])).toBeNull();
  });

  it("is order-insensitive: sorted, reverse-sorted, and shuffled agree", () => {
    const gaps = [27, 29, 31, 33, 35];
    const sorted = startsFromGaps(gaps);
    const reversed = [...sorted].reverse();
    const shuffled = [sorted[3], sorted[0], sorted[5], sorted[2], sorted[1], sorted[4]];

    expect(medianCycleLength(sorted)).toBe(31);
    expect(medianCycleLength(reversed)).toBe(31);
    expect(medianCycleLength(shuffled)).toBe(31);
  });

  it("keeps only the six most recent gaps of a long history", () => {
    // Seven gaps: the 90-day outlier is older than the six-gap window.
    const starts = startsFromGaps([90, 27, 29, 31, 33, 35, 37]);

    // Window [27,29,31,33,35,37] -> (31 + 33) / 2 = 32.
    expect(medianCycleLength(starts)).toBe(32);
    expect(medianCycleLength([...starts].reverse())).toBe(32);
  });

  it("de-duplicates before slicing so repeats cannot shrink the window", () => {
    // Three duplicate starts collapse to one gap, not a zero-length cycle.
    expect(
      medianCycleLength(["2026-01-01", "2026-01-01", "2026-01-01", "2026-03-01"]),
    ).toBe(59);
  });

  it("measures leap days and the extreme years without drift", () => {
    expect(medianCycleLength(["2024-01-01", "2024-02-29"])).toBe(59);
    expect(medianCycleLength(["2099-12-01", "2100-01-01"])).toBe(31);
    expect(medianCycleLength(["1900-01-01", "1900-03-01"])).toBe(59);
  });
});

describe("LONG_GAP_MIN_DAYS 59 vs 60 boundary", () => {
  it("keeps a 59-day gap when no personal baseline exists", () => {
    expect(LONG_GAP_MIN_DAYS).toBe(60);
    const result = estimateNextCycle(periodsFromGaps([59]));

    expect(result.gaps.map((gap) => gap.days)).toEqual([59]);
    expect(result.gaps[0].isLongGap).toBe(false);
    expect(result.estimate).toMatchObject({
      medianCycleLength: 59,
      basedOnCycles: 1,
      expectedStartDate: "2026-04-29",
    });
    expect(result.excludedLongGaps).toEqual([]);
  });

  it("flags a 60-day gap and refuses to estimate from it alone", () => {
    const result = estimateNextCycle(periodsFromGaps([60]));

    expect(result.gaps[0].isLongGap).toBe(true);
    expect(result.gaps[0].usedInEstimate).toBe(false);
    expect(result.estimate).toBeNull();
    expect(result.excludedLongGaps).toEqual([
      {
        periodId: "period-2026-03-02",
        fromStartDate: "2026-01-01",
        toStartDate: "2026-03-02",
        days: 60,
      },
    ]);
  });

  it("flags 59 days once it is also 1.75x the personal baseline", () => {
    // Baseline 28 -> round(28 * 1.75) = 49, so 59 is over the personal rule.
    const result = estimateNextCycle(periodsFromGaps([28, 28, 59]));
    const longGap = gapByDays(result.gaps, 59);

    expect(longGap?.isLongGap).toBe(true);
    expect(result.excludedLongGaps).toHaveLength(1);
    expect(result.estimate?.basedOnCycles).toBe(2);
  });
});

describe("LONG_GAP_MEDIAN_MULTIPLIER exact boundary", () => {
  it("flags a gap exactly at round(baseline * 1.75)", () => {
    expect(LONG_GAP_MEDIAN_MULTIPLIER).toBe(1.75);
    // Baseline 24 -> round(24 * 1.75) = 42. Equality counts as "as long as".
    const result = estimateNextCycle(periodsFromGaps([24, 24, 42]));

    expect(result.gaps.map((gap) => gap.isLongGap)).toEqual([
      false,
      false,
      true,
    ]);
    expect(result.excludedLongGaps).toHaveLength(1);
    expect(result.excludedLongGaps[0].days).toBe(42);
    expect(result.estimate).toMatchObject({
      medianCycleLength: 24,
      basedOnCycles: 2,
    });
  });

  it("does not flag one day below that threshold", () => {
    const result = estimateNextCycle(periodsFromGaps([24, 24, 41]));

    expect(result.gaps.map((gap) => gap.isLongGap)).toEqual([
      false,
      false,
      false,
    ]);
    expect(result.estimate).toMatchObject({
      medianCycleLength: 24,
      basedOnCycles: 3,
    });
  });

  it("rounds the threshold before comparing (baseline 26 -> 46, not 45)", () => {
    // 26 * 1.75 = 45.5, Math.round -> 46: 45 stays, 46 is flagged.
    const kept = estimateNextCycle(periodsFromGaps([26, 26, 45]));
    expect(gapByDays(kept.gaps, 45)?.isLongGap).toBe(false);

    const flagged = estimateNextCycle(periodsFromGaps([26, 26, 46]));
    expect(gapByDays(flagged.gaps, 46)?.isLongGap).toBe(true);
  });

  it("does not flag two ordinary gaps [24, 42] with no third data point", () => {
    // Baseline is the median of both ordinary gaps (33), not of the smaller one,
    // so 42 sits well under round(33 * 1.75) = 58.
    const result = estimateNextCycle(periodsFromGaps([24, 42]));

    expect(result.gaps.map((gap) => gap.isLongGap)).toEqual([false, false]);
    expect(result.estimate).toMatchObject({
      medianCycleLength: 33,
      basedOnCycles: 2,
      halfWidthDays: MIN_ESTIMATE_HALF_WIDTH_DAYS,
    });
  });
});

describe("estimateNextCycle volume and ordering", () => {
  it("returns an empty result for no periods", () => {
    const result = estimateNextCycle([]);

    expect(result).toEqual({
      estimate: null,
      gaps: [],
      excludedLongGaps: [],
      overriddenLongGaps: [],
    });
  });

  it("caps basedOnCycles at MAX_RECENT_CYCLES with a long history", () => {
    const result = estimateNextCycle(
      periodsFromGaps([28, 28, 28, 28, 28, 28, 28, 28, 28, 28]),
    );

    expect(MAX_RECENT_CYCLES).toBe(6);
    expect(result.gaps).toHaveLength(10);
    expect(result.estimate?.basedOnCycles).toBe(6);
    expect(result.estimate?.medianCycleLength).toBe(28);
    expect(result.gaps.filter((gap) => gap.usedInEstimate)).toHaveLength(6);
  });

  it("produces the same estimate for reversed input", () => {
    const periods = periodsFromGaps([27, 29, 31, 33]);
    const forward = estimateNextCycle(periods);
    const backward = estimateNextCycle([...periods].reverse());

    expect(backward.estimate).toEqual(forward.estimate);
    expect(backward.gaps.map((gap) => gap.days)).toEqual(
      forward.gaps.map((gap) => gap.days),
    );
    expect(backward.excludedLongGaps).toEqual(forward.excludedLongGaps);
  });

  it("treats every gap in an all-long history as excluded", () => {
    const result = estimateNextCycle(periodsFromGaps([70, 90]));

    expect(result.gaps.map((gap) => gap.isLongGap)).toEqual([true, true]);
    expect(result.gaps.every((gap) => !gap.usedInEstimate)).toBe(true);
    expect(result.estimate).toBeNull();
    // Newest first.
    expect(result.excludedLongGaps.map((gap) => gap.days)).toEqual([90, 70]);
  });

  it("reports consecutive long gaps newest-first", () => {
    const result = estimateNextCycle(periodsFromGaps([70, 80, 28]));

    expect(result.gaps.map((gap) => gap.days)).toEqual([70, 80, 28]);
    expect(result.excludedLongGaps.map((gap) => gap.days)).toEqual([80, 70]);
    expect(result.excludedLongGaps.map((gap) => gap.fromStartDate)).toEqual([
      startsFromGaps([70, 80])[1],
      startsFromGaps([70])[0],
    ]);
  });
});

describe("excludedLongGaps window semantics", () => {
  it("reports every excluded gap while the recent window is not yet full", () => {
    // Two ordinary gaps only, so the six-slot window has room: an ancient
    // 100-day gap could still enter it, so the app still asks about it.
    const result = estimateNextCycle(periodsFromGaps([100, 28, 28]));

    expect(result.estimate?.basedOnCycles).toBe(2);
    expect(result.excludedLongGaps.map((gap) => gap.days)).toEqual([100]);
  });

  it("does not nag about a long gap that ends at the window edge", () => {
    // 80 then six ordinary gaps: the window is full and the long gap ends
    // exactly where the oldest used gap starts, so it can no longer change the
    // estimate and the owner needs no prompt.
    const result = estimateNextCycle(
      periodsFromGaps([80, 28, 28, 28, 28, 28, 28]),
    );

    expect(result.estimate?.basedOnCycles).toBe(MAX_RECENT_CYCLES);
    expect(result.excludedLongGaps).toEqual([]);
  });

  it("stops nagging once the long gap is strictly older than the window", () => {
    // One extra ordinary cycle pushes the 80-day gap outside the used window.
    const result = estimateNextCycle(
      periodsFromGaps([80, 28, 28, 28, 28, 28, 28, 28]),
    );

    expect(result.estimate?.basedOnCycles).toBe(MAX_RECENT_CYCLES);
    expect(result.excludedLongGaps).toEqual([]);
  });

  it("silently drops an overridden long gap that fell out of the window", () => {
    // The override makes the ancient gap eligible, but it is still the oldest
    // and therefore sliced away. Documented behaviour: it is neither reported
    // as excluded nor as overridden, and it is not used.
    const starts = startsFromGaps([80, 28, 28, 28, 28, 28, 28, 28]);
    const result = estimateNextCycle(
      periodsFromGaps(
        [80, 28, 28, 28, 28, 28, 28, 28],
        [starts[1]],
      ),
    );

    const ancient = gapByDays(result.gaps, 80);
    expect(ancient?.isLongGap).toBe(true);
    expect(ancient?.includedByOverride).toBe(true);
    expect(ancient?.usedInEstimate).toBe(false);
    expect(result.excludedLongGaps).toEqual([]);
    expect(result.overriddenLongGaps).toEqual([]);
    expect(result.estimate?.basedOnCycles).toBe(MAX_RECENT_CYCLES);
  });
});

describe("MAD half-width boundaries", () => {
  function halfWidthFor(gaps: readonly number[]) {
    const result = estimateNextCycle(periodsFromGaps(gaps));
    return {
      median: result.estimate?.medianCycleLength,
      mad: result.estimate?.madDays,
      halfWidth: result.estimate?.halfWidthDays,
      flagged: result.gaps.filter((gap) => gap.isLongGap).length,
    };
  }

  it("clamps a flat history (mad 0) up to the 2-day floor", () => {
    expect(halfWidthFor([28, 28, 28])).toMatchObject({
      median: 28,
      mad: 0,
      halfWidth: MIN_ESTIMATE_HALF_WIDTH_DAYS,
      flagged: 0,
    });
  });

  it("clamps a half-day mad (0.5) up to the 2-day floor", () => {
    // Gaps [28,28,29,29]: median 28.5, every deviation 0.5.
    expect(halfWidthFor([28, 28, 29, 29])).toMatchObject({
      median: 28.5,
      mad: 0.5,
      halfWidth: MIN_ESTIMATE_HALF_WIDTH_DAYS,
      flagged: 0,
    });
  });

  it("keeps mad 1.5 and mad 2.0 at the floor", () => {
    // [28,28,31,33]: median 29.5, deviations 1.5/1.5/1.5/3.5 -> mad 1.5.
    expect(halfWidthFor([28, 28, 31, 33])).toMatchObject({
      median: 29.5,
      mad: 1.5,
      halfWidth: MIN_ESTIMATE_HALF_WIDTH_DAYS,
    });

    // [26,28,34]: median 28, deviations 2/0/6 -> mad 2.
    expect(halfWidthFor([26, 28, 34])).toMatchObject({
      median: 28,
      mad: 2,
      halfWidth: MIN_ESTIMATE_HALF_WIDTH_DAYS,
    });
  });

  it("steps to 3 days once mad exceeds 2", () => {
    // Gaps [26,26,31,31]: median 28.5, every deviation 2.5 -> ceil(2.5) = 3.
    // 2.1 is unreachable: gaps are integers, so mad is always a multiple of 0.5.
    expect(halfWidthFor([26, 26, 31, 31])).toMatchObject({
      median: 28.5,
      mad: 2.5,
      halfWidth: 3,
    });
  });

  it("reaches exactly the 5-day ceiling and then clamps", () => {
    // [23,28,33,33,38]: median 33, deviations 10/5/0/0/5 -> mad 5.
    expect(halfWidthFor([23, 28, 33, 33, 38])).toMatchObject({
      median: 33,
      mad: 5,
      halfWidth: MAX_ESTIMATE_HALF_WIDTH_DAYS,
    });

    // [20,30,40]: median 30, deviations 10/0/10 -> mad 10 -> clamped to 5.
    expect(halfWidthFor([20, 30, 40])).toMatchObject({
      median: 30,
      mad: 10,
      halfWidth: MAX_ESTIMATE_HALF_WIDTH_DAYS,
    });
  });
});

describe("includeLongGap on ordinary gaps", () => {
  it("never marks an ordinary gap as overridden", () => {
    const starts = startsFromGaps([28, 28, 28]);
    const result = estimateNextCycle(periodsFromGaps([28, 28, 28], [starts[2]]));

    expect(starts).toHaveLength(4);
    expect(result.gaps.map((gap) => gap.isLongGap)).toEqual([
      false,
      false,
      false,
    ]);
    expect(result.gaps.map((gap) => gap.includedByOverride)).toEqual([
      false,
      false,
      false,
    ]);
    expect(result.gaps.every((gap) => gap.usedInEstimate)).toBe(true);
    expect(result.overriddenLongGaps).toEqual([]);
    expect(result.excludedLongGaps).toEqual([]);
    expect(result.estimate).toMatchObject({
      medianCycleLength: 28,
      basedOnCycles: 3,
    });
  });

  it("only counts the override on the gap that ends at that period", () => {
    // Override on the *from* period of the long gap must not include the gap:
    // the flag describes the gap ending at that start date.
    const starts = startsFromGaps([28, 68]);
    const result = estimateNextCycle([
      { id: "a", startDate: starts[0], endDate: null, includeLongGap: true },
      { id: "b", startDate: starts[1], endDate: null },
      { id: "c", startDate: starts[2], endDate: null },
    ]);

    const longGap = gapByDays(result.gaps, 68);
    expect(longGap?.isLongGap).toBe(true);
    expect(longGap?.includedByOverride).toBe(false);
    expect(longGap?.usedInEstimate).toBe(false);
    expect(result.excludedLongGaps).toHaveLength(1);
  });
});

describe("year-window safety", () => {
  it("estimates normally right up to the last supported window", () => {
    // Newest cycle 2100-12-01, median 28 -> expected 2100-12-29, window through
    // 2100-12-31, the last date the app accepts.
    const result = estimateNextCycle(
      periodsFromGaps([28], [], "2100-11-03"),
    );

    expect(result.estimate).toMatchObject({
      expectedStartDate: "2100-12-29",
      windowStartDate: "2100-12-27",
      windowEndDate: "2100-12-31",
    });
  });

  it("returns no estimate instead of throwing when the next start passes 2100", () => {
    // Newest cycle 2100-12-20 plus a 30-day median predicts 2101-01-19, which
    // has no representable calendar day. The server component must still render.
    const result = estimateNextCycle(periodsFromGaps([30], [], "2100-11-20"));

    expect(result.estimate).toBeNull();
    // The gaps themselves are still reported so the history list can render.
    expect(result.gaps.map((gap) => gap.days)).toEqual([30]);
  });
});

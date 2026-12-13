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

/** Builds periods from start dates so gaps stay readable in the assertions. */
function periodsFromStartDates(
  startDates: readonly string[],
  overrides: Record<string, boolean> = {},
): CyclePeriodForEstimate[] {
  return startDates.map((startDate) => ({
    id: `period-${startDate}`,
    startDate,
    endDate: null,
    includeLongGap: overrides[startDate] ?? false,
  }));
}

describe("medianCycleLength", () => {
  it("returns null below two unique start dates", () => {
    expect(medianCycleLength([])).toBeNull();
    expect(medianCycleLength(["2026-01-01"])).toBeNull();
    expect(medianCycleLength(["2026-01-01", "2026-01-01"])).toBeNull();
  });

  it("returns the single gap for two start dates", () => {
    expect(medianCycleLength(["2026-01-01", "2026-01-29"])).toBe(28);
  });

  it("returns the middle gap for an odd count, tolerating unsorted input", () => {
    // Gaps 28, 30, 32 -> median 30.
    expect(
      medianCycleLength(["2026-04-01", "2026-01-01", "2026-02-28", "2026-01-29"]),
    ).toBe(30);
  });

  it("averages the two middle gaps for an even count", () => {
    // Gaps 28, 30, 32, 33 -> (30 + 32) / 2 = 31.
    const startDates = [
      "2026-01-01",
      "2026-01-29", // +28
      "2026-02-28", // +30
      "2026-04-01", // +32
      "2026-05-03", // +33
    ];
    expect(medianCycleLength(startDates)).toBe(31);
  });

  it("uses only the last six gaps", () => {
    // Eight cycles: the first two gaps are wildly off and must be ignored.
    const startDates = [
      "2025-08-01", // gap 90 to next
      "2025-10-30",
      "2025-11-27", // 28
      "2025-12-25", // 28
      "2026-01-22", // 28
      "2026-02-19", // 28
      "2026-03-19", // 28
      "2026-04-16", // 28
      "2026-05-14", // 28
    ];
    expect(medianCycleLength(startDates)).toBe(28);
  });

  it("de-duplicates identical start dates before measuring", () => {
    expect(
      medianCycleLength(["2026-01-01", "2026-01-01", "2026-01-29"]),
    ).toBe(28);
  });

  it("handles leap years and year rollover", () => {
    expect(medianCycleLength(["2024-02-01", "2024-02-29"])).toBe(28);
    expect(
      medianCycleLength(["2026-12-01", "2026-12-31", "2027-01-28"]),
    ).toBe(29);
  });

  it("throws a RangeError for impossible calendar dates", () => {
    expect(() => medianCycleLength(["2026-02-31", "2026-03-01"])).toThrow(
      RangeError,
    );
    expect(() => medianCycleLength(["not-a-date", "2026-03-01"])).toThrow(
      RangeError,
    );
  });

  it("exposes the documented window constants", () => {
    expect(MAX_RECENT_CYCLES).toBe(6);
    expect(LONG_GAP_MIN_DAYS).toBe(60);
    expect(LONG_GAP_MEDIAN_MULTIPLIER).toBe(1.75);
    expect(MIN_ESTIMATE_HALF_WIDTH_DAYS).toBe(2);
    expect(MAX_ESTIMATE_HALF_WIDTH_DAYS).toBe(5);
  });
});

describe("estimateNextCycle", () => {
  it("returns null with a single period and no prompt", () => {
    const result = estimateNextCycle(periodsFromStartDates(["2026-01-01"]));

    expect(result.estimate).toBeNull();
    expect(result.gaps).toEqual([]);
    expect(result.excludedLongGaps).toEqual([]);
    expect(result.overriddenLongGaps).toEqual([]);
  });

  it("uses a fixed ±2 day window with one or two gaps", () => {
    const single = estimateNextCycle(
      periodsFromStartDates(["2026-01-01", "2026-01-29"]),
    );
    expect(single.estimate).toMatchObject({
      expectedStartDate: "2026-02-26",
      windowStartDate: "2026-02-24",
      windowEndDate: "2026-02-28",
      medianCycleLength: 28,
      halfWidthDays: 2,
      madDays: null,
      isAdaptiveWidth: false,
      basedOnCycles: 1,
    });

    const two = estimateNextCycle(
      periodsFromStartDates(["2026-01-01", "2026-01-29", "2026-02-26"]),
    );
    expect(two.estimate).toMatchObject({
      medianCycleLength: 28,
      halfWidthDays: MIN_ESTIMATE_HALF_WIDTH_DAYS,
      isAdaptiveWidth: false,
      basedOnCycles: 2,
    });
  });

  it("widens the window with MAD once three gaps exist", () => {
    // Gaps 26, 28, 34 -> median 28, deviations 2, 0, 6 -> MAD 2.
    const result = estimateNextCycle(
      periodsFromStartDates([
        "2026-01-01",
        "2026-01-27",
        "2026-02-24",
        "2026-03-30",
      ]),
    );

    expect(result.estimate).toMatchObject({
      medianCycleLength: 28,
      madDays: 2,
      halfWidthDays: 2,
      isAdaptiveWidth: true,
      basedOnCycles: 3,
    });
  });

  it("clamps the adaptive half-width between 2 and 5 days", () => {
    // Gaps 22, 34, 35 -> median 34, deviations 12/0/1 -> MAD 1 -> floor of 2.
    const tight = estimateNextCycle(
      periodsFromStartDates([
        "2026-01-01",
        "2026-01-23",
        "2026-02-26",
        "2026-04-02",
      ]),
    );
    expect(tight.estimate?.madDays).toBe(1);
    expect(tight.estimate?.halfWidthDays).toBe(MIN_ESTIMATE_HALF_WIDTH_DAYS);

    // Gaps 30, 30, 40 -> median 30, deviations 0/0/10 -> MAD 0 -> floor of 2.
    const flat = estimateNextCycle(
      periodsFromStartDates([
        "2026-01-01",
        "2026-01-31",
        "2026-03-02",
        "2026-04-11",
      ]),
    );
    expect(flat.estimate?.madDays).toBe(0);
    expect(flat.estimate?.halfWidthDays).toBe(MIN_ESTIMATE_HALF_WIDTH_DAYS);

    // Gaps 24, 30, 40 -> median 30, deviations 6/0/10 -> MAD 6 -> clamped to 5.
    const wide = estimateNextCycle(
      periodsFromStartDates([
        "2026-01-01",
        "2026-01-25",
        "2026-02-24",
        "2026-04-05",
      ]),
    );
    expect(wide.estimate?.madDays).toBe(6);
    expect(wide.estimate?.halfWidthDays).toBe(MAX_ESTIMATE_HALF_WIDTH_DAYS);
  });

  it("auto-excludes any gap of 60 days or more", () => {
    // 2026-01-01 + 68 days = 2026-03-10: a skipped log, not a long cycle.
    const result = estimateNextCycle(
      periodsFromStartDates([
        "2026-01-01",
        "2026-01-29",
        "2026-02-26",
        "2026-05-05",
      ]),
    );

    const longGap = result.gaps.find((gap) => gap.days === 68);
    expect(longGap?.isLongGap).toBe(true);
    expect(longGap?.usedInEstimate).toBe(false);
    expect(result.estimate).toMatchObject({
      medianCycleLength: 28,
      basedOnCycles: 2,
    });
    expect(result.excludedLongGaps).toEqual([
      {
        periodId: "period-2026-05-05",
        fromStartDate: "2026-02-26",
        toStartDate: "2026-05-05",
        days: 68,
      },
    ]);
  });

  it("auto-excludes a gap 1.75x the personal baseline", () => {
    // Baseline 28 -> threshold round(28 * 1.75) = 49; the 52-day gap is flagged.
    const result = estimateNextCycle(
      periodsFromStartDates([
        "2026-01-01",
        "2026-01-29",
        "2026-02-26",
        "2026-03-26",
        "2026-05-17",
      ]),
    );

    const flagged = result.gaps.find((gap) => gap.days === 52);
    expect(flagged?.isLongGap).toBe(true);
    expect(result.excludedLongGaps).toHaveLength(1);
    expect(result.excludedLongGaps[0].days).toBe(52);
    expect(result.estimate?.basedOnCycles).toBe(3);
  });

  it("re-includes a flagged gap when the owner overrides it", () => {
    const result = estimateNextCycle(
      periodsFromStartDates(
        ["2026-01-01", "2026-01-29", "2026-02-26", "2026-05-05"],
        { "2026-05-05": true },
      ),
    );

    const longGap = result.gaps.find((gap) => gap.days === 68);
    expect(longGap?.isLongGap).toBe(true);
    expect(longGap?.includedByOverride).toBe(true);
    expect(longGap?.usedInEstimate).toBe(true);
    expect(result.excludedLongGaps).toEqual([]);
    expect(result.overriddenLongGaps).toEqual([
      {
        periodId: "period-2026-05-05",
        fromStartDate: "2026-02-26",
        toStartDate: "2026-05-05",
        days: 68,
      },
    ]);
    // Gaps 28, 28, 68 -> an overridden long gap does move the median.
    expect(result.estimate).toMatchObject({
      medianCycleLength: 28,
      basedOnCycles: 3,
    });
  });

  it("returns no estimate and a prompt when every gap is excluded", () => {
    const result = estimateNextCycle(
      periodsFromStartDates(["2026-01-01", "2026-05-01"]),
    );

    expect(result.gaps).toHaveLength(1);
    expect(result.estimate).toBeNull();
    expect(result.excludedLongGaps).toHaveLength(1);
    expect(result.excludedLongGaps[0].days).toBe(120);
  });

  it("stops nagging about a long gap that fell out of the recent window", () => {
    const startDates = [
      "2026-01-01",
      "2026-01-11", // short
      "2026-04-01", // 80-day flagged gap, long since outside the recent window
      "2026-04-29",
      "2026-05-27",
      "2026-06-24",
      "2026-07-22",
      "2026-08-19",
      "2026-09-16",
      "2026-10-14",
    ];

    const result = estimateNextCycle(periodsFromStartDates(startDates));

    expect(result.gaps.some((gap) => gap.days === 80 && gap.isLongGap)).toBe(
      true,
    );
    expect(result.excludedLongGaps).toEqual([]);
    expect(result.estimate?.basedOnCycles).toBe(MAX_RECENT_CYCLES);
  });

  it("ignores duplicate start dates instead of producing a zero-day cycle", () => {
    const result = estimateNextCycle([
      { id: "a", startDate: "2026-01-01", endDate: null },
      { id: "b", startDate: "2026-01-01", endDate: null },
      { id: "c", startDate: "2026-01-29", endDate: null },
    ]);

    expect(result.gaps.map((gap) => gap.days)).toEqual([28]);
    expect(result.estimate?.basedOnCycles).toBe(1);
  });

  it("sorts unsorted input before measuring gaps", () => {
    const result = estimateNextCycle([
      { id: "c", startDate: "2026-03-01", endDate: null },
      { id: "a", startDate: "2026-01-01", endDate: null },
      { id: "b", startDate: "2026-02-01", endDate: null },
    ]);

    expect(result.gaps.map((gap) => gap.toStartDate)).toEqual([
      "2026-02-01",
      "2026-03-01",
    ]);
    expect(result.estimate?.expectedStartDate).toBe("2026-03-31");
  });

  it("throws a RangeError for impossible calendar dates", () => {
    expect(() =>
      estimateNextCycle([
        { id: "a", startDate: "2026-02-31", endDate: null },
      ]),
    ).toThrow(RangeError);
  });
});

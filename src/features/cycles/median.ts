/**
 * Cycle-length estimate from period start dates only.
 *
 * The prediction is a plain median of recent start-to-start gaps plus a
 * symmetric window whose half-width follows the median absolute deviation
 * (MAD). It is arithmetic on logged dates, never a medical or fertility
 * claim (docs/product.md).
 */
import { addIsoDays, diffIsoDays, parseIsoDateToUtc } from "./dates";

/** Only the most recent gaps may influence the estimate. */
export const MAX_RECENT_CYCLES = 6;

/** Any start-to-start gap this long is treated as a logging gap, not a cycle. */
export const LONG_GAP_MIN_DAYS = 60;

/** A gap this much longer than the personal baseline is also a logging gap. */
export const LONG_GAP_MEDIAN_MULTIPLIER = 1.75;

export const MIN_ESTIMATE_HALF_WIDTH_DAYS = 2;
export const MAX_ESTIMATE_HALF_WIDTH_DAYS = 5;

export interface CyclePeriodForEstimate {
  id: string;
  startDate: string;
  endDate: string | null;
  includeLongGap?: boolean;
}

export interface CycleGap {
  fromPeriodId: string;
  fromStartDate: string;
  toPeriodId: string;
  toStartDate: string;
  days: number;
  /** Flagged as a logging gap; `includedByOverride` only matters then. */
  isLongGap: boolean;
  includedByOverride: boolean;
  usedInEstimate: boolean;
}

export interface LongGapSummary {
  periodId: string;
  fromStartDate: string;
  toStartDate: string;
  days: number;
}

export interface CycleEstimate {
  expectedStartDate: string;
  windowStartDate: string;
  windowEndDate: string;
  medianCycleLength: number;
  halfWidthDays: number;
  /** `null` below 3 gaps: a spread needs at least three data points. */
  madDays: number | null;
  isAdaptiveWidth: boolean;
  basedOnCycles: number;
}

export interface CycleEstimateResult {
  estimate: CycleEstimate | null;
  gaps: CycleGap[];
  /** Newest first, so the UI can ask about the most recent gap only. */
  excludedLongGaps: LongGapSummary[];
  overriddenLongGaps: LongGapSummary[];
}

function requireUtcDate(iso: string): Date {
  const date = parseIsoDateToUtc(iso);
  if (!date) {
    throw new RangeError("Invalid ISO calendar date.");
  }
  return date;
}

/** Exact median: the middle value, or the mean of the middle two. */
function medianOf(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Median of the most recent start-to-start gaps. Identical start dates are
 * de-duplicated so a double-logged day cannot fake a zero-length cycle.
 */
export function medianCycleLength(
  startDates: readonly string[],
): number | null {
  for (const startDate of startDates) {
    requireUtcDate(startDate);
  }

  const unique = [...new Set(startDates)].sort();
  if (unique.length < 2) {
    return null;
  }

  const gaps: number[] = [];
  for (let index = 1; index < unique.length; index += 1) {
    gaps.push(diffIsoDays(unique[index - 1], unique[index]));
  }

  return medianOf(gaps.slice(-MAX_RECENT_CYCLES));
}

export function estimateNextCycle(
  periods: readonly CyclePeriodForEstimate[],
): CycleEstimateResult {
  for (const period of periods) {
    requireUtcDate(period.startDate);
  }

  const ordered = [...periods].sort((a, b) =>
    a.startDate === b.startDate
      ? a.id.localeCompare(b.id)
      : a.startDate.localeCompare(b.startDate),
  );

  const gaps: CycleGap[] = [];
  for (let index = 1; index < ordered.length; index += 1) {
    const from = ordered[index - 1];
    const to = ordered[index];
    const days = diffIsoDays(from.startDate, to.startDate);
    if (days <= 0) {
      continue;
    }
    gaps.push({
      fromPeriodId: from.id,
      fromStartDate: from.startDate,
      toPeriodId: to.id,
      toStartDate: to.startDate,
      days,
      isLongGap: false,
      includedByOverride: false,
      usedInEstimate: false,
    });
  }

  flagLongGaps(gaps, ordered);

  const eligible = gaps.filter(
    (gap) => !gap.isLongGap || gap.includedByOverride,
  );
  const usedGaps = eligible.slice(-MAX_RECENT_CYCLES);
  for (const gap of usedGaps) {
    gap.usedInEstimate = true;
  }

  const excludedLongGaps = gaps
    .filter(
      (gap) =>
        gap.isLongGap &&
        !gap.includedByOverride &&
        // Ignore ancient gaps: nagging about a gap far outside the window the
        // estimate actually uses would never change the number shown. Strictly
        // older, so a gap ending at the window edge is already covered by the
        // six newer ones and needs no answer.
        (usedGaps.length < MAX_RECENT_CYCLES ||
          gap.toStartDate > usedGaps[0].fromStartDate),
    )
    .map(toLongGapSummary)
    .reverse();

  const overriddenLongGaps = usedGaps
    .filter((gap) => gap.isLongGap && gap.includedByOverride)
    .map(toLongGapSummary)
    .reverse();

  if (usedGaps.length === 0) {
    return {
      estimate: null,
      gaps,
      excludedLongGaps,
      overriddenLongGaps,
    };
  }

  const lengths = usedGaps.map((gap) => gap.days);
  const medianLength = medianOf(lengths);
  const isAdaptiveWidth = lengths.length >= 3;
  const madDays = isAdaptiveWidth
    ? medianOf(lengths.map((days) => Math.abs(days - medianLength)))
    : null;
  const halfWidthDays =
    madDays === null
      ? MIN_ESTIMATE_HALF_WIDTH_DAYS
      : clamp(
          Math.ceil(madDays),
          MIN_ESTIMATE_HALF_WIDTH_DAYS,
          MAX_ESTIMATE_HALF_WIDTH_DAYS,
        );

  const latestStartDate = ordered[ordered.length - 1].startDate;

  // A prediction that would leave the 1900..2100 calendar window has no day to
  // render; report "no estimate" instead of throwing inside a server component.
  let expectedStartDate: string;
  let windowStartDate: string;
  let windowEndDate: string;
  try {
    expectedStartDate = addIsoDays(latestStartDate, Math.round(medianLength));
    windowStartDate = addIsoDays(expectedStartDate, -halfWidthDays);
    windowEndDate = addIsoDays(expectedStartDate, halfWidthDays);
  } catch (error) {
    if (error instanceof RangeError) {
      return {
        estimate: null,
        gaps,
        excludedLongGaps,
        overriddenLongGaps,
      };
    }
    throw error;
  }

  return {
    estimate: {
      expectedStartDate,
      windowStartDate,
      windowEndDate,
      medianCycleLength: medianLength,
      halfWidthDays,
      madDays,
      isAdaptiveWidth,
      basedOnCycles: usedGaps.length,
    },
    gaps,
    excludedLongGaps,
    overriddenLongGaps,
  };
}

/**
 * Marks logging gaps two ways: an absolute floor (60 days) and a personal
 * one (1.75x the median of the ordinary gaps). Both are pure arithmetic on
 * logged dates, so the app never claims anything about a real cycle.
 */
function flagLongGaps(
  gaps: CycleGap[],
  ordered: readonly CyclePeriodForEstimate[],
): void {
  const includeOverrideByPeriodId = new Map(
    ordered.map((period) => [period.id, Boolean(period.includeLongGap)]),
  );

  const ordinary = gaps.filter((gap) => gap.days < LONG_GAP_MIN_DAYS);
  const baseline =
    ordinary.length >= 2
      ? medianOf(ordinary.slice(-MAX_RECENT_CYCLES).map((gap) => gap.days))
      : null;

  for (const gap of gaps) {
    const overBaseline =
      baseline !== null &&
      gap.days < LONG_GAP_MIN_DAYS &&
      gap.days >= Math.round(baseline * LONG_GAP_MEDIAN_MULTIPLIER);

    gap.isLongGap = gap.days >= LONG_GAP_MIN_DAYS || overBaseline;
    gap.includedByOverride =
      gap.isLongGap &&
      includeOverrideByPeriodId.get(gap.toPeriodId) === true;
  }
}

function toLongGapSummary(gap: CycleGap): LongGapSummary {
  return {
    periodId: gap.toPeriodId,
    fromStartDate: gap.fromStartDate,
    toStartDate: gap.toStartDate,
    days: gap.days,
  };
}

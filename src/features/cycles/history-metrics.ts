/**
 * Pure History derivations and filters.
 *
 * Every helper is arithmetic on the owner's own logged `YYYY-MM-DD` dates:
 * nothing reads the clock, nothing decrypts a note, and nothing claims
 * anything medical. Reading the median cycle length straight off the estimate
 * keeps History and Home from ever disagreeing (ADR 0017).
 */
import { diffIsoDaysInclusive, parseIsoDateToUtc } from "./dates";
import type { CycleEstimateResult, CycleGap } from "./median";
import type { PeriodSummaryDto } from "./periods";

export interface CommonHeavyDay {
  /** 1-based calendar day index inside the cycle that starts the period. */
  dayNumber: number;
  cycleCount: number;
}

export interface HistoryInsights {
  loggedCount: number;
  medianCycleLength: number | null;
  typicalPeriodLength: number | null;
  cycleSpreadDays: number | null;
  shortestCycleDays: number | null;
  longestCycleDays: number | null;
  commonHeavyDay: CommonHeavyDay | null;
}

export interface RhythmBar {
  periodId: string;
  startDate: string;
  endDate: string | null;
  isOngoing: boolean;
  periodLengthDays: number | null;
  cycleGapDays: number | null;
  isLongGap: boolean;
  isCapped: boolean;
  heavyDaysCount: number;
  hasPrivateNote: boolean;
}

export interface RhythmChartData {
  scaleMaxDays: number;
  medianCycleLength: number | null;
  bars: RhythmBar[];
}

export interface HistoryFilter {
  /** `ALL` keeps every year; anything else is a `YYYY` string. */
  year: string;
  heavyOnly: boolean;
  noteOnly: boolean;
  longGapOnly: boolean;
}

export interface HistoryYearGroup {
  year: string;
  periods: PeriodSummaryDto[];
}

/** Bars may never shrink below a month: a tiny median would look alarming. */
const MIN_SCALE_MAX_DAYS = 35;
const SCALE_HEADROOM_DAYS = 8;
/** An outlier gap is clamped so it cannot crush the normal bars to slivers. */
const SCALE_GAP_CAP_DAYS = 60;

function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function isUsableCycleGap(gap: CycleGap): boolean {
  return !gap.isLongGap || gap.includedByOverride;
}

function computeCommonHeavyDay(
  periods: readonly PeriodSummaryDto[],
): CommonHeavyDay | null {
  const cyclesByDayNumber = new Map<number, Set<string>>();

  for (const period of periods) {
    if (!parseIsoDateToUtc(period.startDate)) {
      continue;
    }
    const heavyDayNumbers = new Set<number>();
    for (const day of period.days) {
      if (day.flowLevel !== "HEAVY") {
        continue;
      }
      // A stray row before the start (or an impossible date) would otherwise
      // produce a negative/huge "day of cycle" that reads as real data.
      if (day.date < period.startDate || !parseIsoDateToUtc(day.date)) {
        continue;
      }
      heavyDayNumbers.add(diffIsoDaysInclusive(period.startDate, day.date));
    }
    for (const dayNumber of heavyDayNumbers) {
      const cycles = cyclesByDayNumber.get(dayNumber);
      if (cycles) {
        cycles.add(period.id);
      } else {
        cyclesByDayNumber.set(dayNumber, new Set([period.id]));
      }
    }
  }

  let best: CommonHeavyDay | null = null;
  for (const [dayNumber, cycles] of cyclesByDayNumber) {
    const cycleCount = cycles.size;
    if (cycleCount < 2) {
      continue;
    }
    if (
      best === null ||
      cycleCount > best.cycleCount ||
      (cycleCount === best.cycleCount && dayNumber < best.dayNumber)
    ) {
      best = { dayNumber, cycleCount };
    }
  }
  return best;
}

export function computeHistoryInsights(
  periods: readonly PeriodSummaryDto[],
  estimateResult: CycleEstimateResult,
): HistoryInsights {
  const completedLengths = periods.flatMap((period) =>
    period.endDate === null
      ? []
      : [diffIsoDaysInclusive(period.startDate, period.endDate)],
  );

  const usableGapDays = estimateResult.gaps
    .filter(isUsableCycleGap)
    .map((gap) => gap.days);

  return {
    loggedCount: periods.length,
    medianCycleLength: estimateResult.estimate?.medianCycleLength ?? null,
    typicalPeriodLength: medianOf(completedLengths),
    cycleSpreadDays: estimateResult.estimate?.halfWidthDays ?? null,
    shortestCycleDays:
      usableGapDays.length === 0 ? null : Math.min(...usableGapDays),
    longestCycleDays:
      usableGapDays.length === 0 ? null : Math.max(...usableGapDays),
    commonHeavyDay: computeCommonHeavyDay(periods),
  };
}

export function buildRhythmBars(
  periods: readonly PeriodSummaryDto[],
  estimateResult: CycleEstimateResult,
  maxBars = 12,
): RhythmChartData {
  const medianCycleLength = estimateResult.estimate?.medianCycleLength ?? null;

  let scaleMaxDays = Math.max(
    MIN_SCALE_MAX_DAYS,
    medianCycleLength === null
      ? MIN_SCALE_MAX_DAYS
      : medianCycleLength + SCALE_HEADROOM_DAYS,
  );
  for (const gap of estimateResult.gaps) {
    if (!isUsableCycleGap(gap)) {
      continue;
    }
    scaleMaxDays = Math.max(
      scaleMaxDays,
      Math.min(gap.days, SCALE_GAP_CAP_DAYS),
    );
  }

  const outgoingGapByPeriodId = new Map<string, CycleGap>();
  for (const gap of estimateResult.gaps) {
    outgoingGapByPeriodId.set(gap.fromPeriodId, gap);
  }

  const bars = [...periods]
    .sort((left, right) => right.startDate.localeCompare(left.startDate))
    .slice(0, Math.max(maxBars, 0))
    .map((period): RhythmBar => {
      const gap = outgoingGapByPeriodId.get(period.id);
      const cycleGapDays = gap?.days ?? null;
      return {
        periodId: period.id,
        startDate: period.startDate,
        endDate: period.endDate,
        isOngoing: period.endDate === null,
        periodLengthDays:
          period.endDate === null
            ? null
            : diffIsoDaysInclusive(period.startDate, period.endDate),
        cycleGapDays,
        isLongGap: gap?.isLongGap ?? false,
        isCapped: cycleGapDays !== null && cycleGapDays > scaleMaxDays,
        heavyDaysCount: period.days.filter((day) => day.flowLevel === "HEAVY")
          .length,
        hasPrivateNote: period.hasPrivateNote,
      };
    });

  return { scaleMaxDays, medianCycleLength, bars };
}

export function extractHistoryYears(
  periods: readonly PeriodSummaryDto[],
): string[] {
  const years = new Set<string>();
  for (const period of periods) {
    years.add(period.startDate.slice(0, 4));
  }
  return [...years].sort((left, right) => right.localeCompare(left));
}

export function filterHistoryPeriods(
  periods: readonly PeriodSummaryDto[],
  gaps: readonly CycleGap[],
  filter: HistoryFilter,
): PeriodSummaryDto[] {
  const longGapTargetIds = new Set(
    gaps.filter((gap) => gap.isLongGap).map((gap) => gap.toPeriodId),
  );

  return periods.filter((period) => {
    if (
      filter.year !== "ALL" &&
      period.startDate.slice(0, 4) !== filter.year
    ) {
      return false;
    }
    if (
      filter.heavyOnly &&
      !period.days.some((day) => day.flowLevel === "HEAVY")
    ) {
      return false;
    }
    if (filter.noteOnly && period.hasPrivateNote !== true) {
      return false;
    }
    if (filter.longGapOnly && !longGapTargetIds.has(period.id)) {
      return false;
    }
    return true;
  });
}

export function groupPeriodsByYear(
  periods: readonly PeriodSummaryDto[],
): HistoryYearGroup[] {
  const byYear = new Map<string, PeriodSummaryDto[]>();
  for (const period of periods) {
    const year = period.startDate.slice(0, 4);
    const group = byYear.get(year);
    if (group) {
      group.push(period);
    } else {
      byYear.set(year, [period]);
    }
  }

  return [...byYear.entries()]
    .map(([year, groupedPeriods]) => ({ year, periods: groupedPeriods }))
    .sort((left, right) => right.year.localeCompare(left.year));
}

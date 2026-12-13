/**
 * Pure Home derivations. Every helper takes "today" as an argument because the
 * server cannot know the visitor's local calendar day (docs/architecture.md
 * Date & Timezone contract), so nothing here reads the clock. All arithmetic is
 * on UTC `YYYY-MM-DD` strings via ./dates.
 */
import { diffIsoDays, diffIsoDaysInclusive } from "./dates";
import type {
  CycleEstimate,
  CycleEstimateResult,
  LongGapSummary,
} from "./median";
import { MAX_PERIOD_DAYS, type FlowLevelValue } from "./period-schemas";
import type { PeriodSummaryDto } from "./periods";

/** Used only to draw a ring before a typical period length exists. */
const FALLBACK_PERIOD_LENGTH_DAYS = 5;

/** A window further out than this is not "coming up" yet, so stay quiet. */
export const UPCOMING_WINDOW_NUDGE_MAX_DAYS = 5;

/**
 * Past this many days the estimate is stale rather than late, and nagging about
 * it would be noise the owner cannot act on.
 */
export const PAST_WINDOW_NUDGE_MAX_DAYS = 30;

export interface CycleStats {
  loggedCount: number;
  medianCycleLength: number | null;
  typicalPeriodLength: number | null;
}

export type HomeWindowState = "upcoming" | "in_window" | "past_window";

export type HomeCycleStatus =
  | { kind: "empty" }
  | {
      kind: "ongoing";
      periodId: string;
      startDate: string;
      dayOfPeriod: number | null;
      todayFlowLevel: FlowLevelValue | null;
      canLogTodayFlow: boolean;
      typicalPeriodLength: number | null;
      arcProgress: number;
    }
  | {
      kind: "between";
      latestStartDate: string;
      cycleDay: number | null;
      daysUntilWindowStart: number | null;
      daysPastWindowEnd: number | null;
      windowState: HomeWindowState | null;
      arcProgress: number;
      estimate: CycleEstimate;
    }
  | {
      kind: "needs_more_data";
      latestStartDate: string;
      cycleDay: number | null;
    };

export type HomeNudge =
  | { kind: "skipped_gap"; gap: LongGapSummary }
  | {
      kind: "upcoming_window";
      daysUntilWindowStart: number;
      windowStartDate: string;
      windowEndDate: string;
    }
  | {
      kind: "in_window";
      windowStartDate: string;
      windowEndDate: string;
    }
  | {
      kind: "past_window";
      daysPastWindowEnd: number;
      windowStartDate: string;
      windowEndDate: string;
    };

function clamp01(value: number): number {
  return Math.min(Math.max(value, 0), 1);
}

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

function newestPeriod(
  periods: readonly PeriodSummaryDto[],
): PeriodSummaryDto | null {
  return periods.reduce<PeriodSummaryDto | null>(
    (newest, period) =>
      newest === null || period.startDate > newest.startDate ? period : newest,
    null,
  );
}

/**
 * The median cycle length is read off the estimate on purpose: the app shows a
 * single median number, so the Home stat can never disagree with the estimate.
 */
export function computeCycleStats(
  periods: readonly PeriodSummaryDto[],
  estimateResult: CycleEstimateResult,
): CycleStats {
  const completedLengths = periods.flatMap((period) =>
    period.endDate === null
      ? []
      : [diffIsoDaysInclusive(period.startDate, period.endDate)],
  );

  return {
    loggedCount: periods.length,
    medianCycleLength: estimateResult.estimate?.medianCycleLength ?? null,
    typicalPeriodLength: medianOf(completedLengths),
  };
}

export function computeHomeCycleStatus(
  periods: readonly PeriodSummaryDto[],
  estimateResult: CycleEstimateResult,
  todayIso: string | null,
): HomeCycleStatus {
  if (periods.length === 0) {
    return { kind: "empty" };
  }

  const openPeriods = periods.filter((period) => period.endDate === null);
  const ongoing = newestPeriod(openPeriods);

  if (ongoing) {
    const { typicalPeriodLength } = computeCycleStats(periods, estimateResult);
    const dayOfPeriod =
      todayIso !== null && todayIso >= ongoing.startDate
        ? diffIsoDaysInclusive(ongoing.startDate, todayIso)
        : null;
    const todayFlowLevel =
      todayIso === null
        ? null
        : (ongoing.days.find((day) => day.date === todayIso)?.flowLevel ??
          null);
    const canLogTodayFlow =
      dayOfPeriod !== null && dayOfPeriod <= MAX_PERIOD_DAYS;

    return {
      kind: "ongoing",
      periodId: ongoing.id,
      startDate: ongoing.startDate,
      dayOfPeriod,
      todayFlowLevel,
      canLogTodayFlow,
      typicalPeriodLength,
      arcProgress:
        dayOfPeriod === null
          ? 0
          : clamp01(
              dayOfPeriod / (typicalPeriodLength ?? FALLBACK_PERIOD_LENGTH_DAYS),
            ),
    };
  }

  const latest = newestPeriod(periods);
  if (latest === null) {
    return { kind: "empty" };
  }

  const cycleDay =
    todayIso !== null && todayIso >= latest.startDate
      ? diffIsoDaysInclusive(latest.startDate, todayIso)
      : null;

  const estimate = estimateResult.estimate;
  if (estimate === null) {
    return {
      kind: "needs_more_data",
      latestStartDate: latest.startDate,
      cycleDay,
    };
  }

  let windowState: HomeWindowState | null = null;
  let daysUntilWindowStart: number | null = null;
  let daysPastWindowEnd: number | null = null;

  if (todayIso !== null) {
    if (todayIso < estimate.windowStartDate) {
      windowState = "upcoming";
      daysUntilWindowStart = diffIsoDays(todayIso, estimate.windowStartDate);
    } else if (todayIso <= estimate.windowEndDate) {
      windowState = "in_window";
    } else {
      windowState = "past_window";
      daysPastWindowEnd = diffIsoDays(estimate.windowEndDate, todayIso);
    }
  }

  const elapsedDays =
    todayIso !== null && todayIso >= latest.startDate
      ? diffIsoDays(latest.startDate, todayIso)
      : 0;

  return {
    kind: "between",
    latestStartDate: latest.startDate,
    cycleDay,
    daysUntilWindowStart,
    daysPastWindowEnd,
    windowState,
    arcProgress:
      estimate.medianCycleLength > 0
        ? clamp01(elapsedDays / estimate.medianCycleLength)
        : 0,
    estimate,
  };
}

/** Calm, descriptive in-app nudge. Never a prediction and never advice. */
export function computeHomeNudge(
  status: HomeCycleStatus,
  estimateResult: CycleEstimateResult,
): HomeNudge | null {
  // A skipped gap is a question about the owner's own logging, and answering it
  // changes the estimate itself, so it outranks a window reminder.
  const skippedGap = estimateResult.excludedLongGaps[0] ?? null;
  if (skippedGap) {
    return { kind: "skipped_gap", gap: skippedGap };
  }

  if (status.kind !== "between" || status.windowState === null) {
    return null;
  }

  const { estimate } = status;

  if (status.windowState === "upcoming") {
    const daysUntilWindowStart = status.daysUntilWindowStart;
    if (
      daysUntilWindowStart === null ||
      daysUntilWindowStart < 1 ||
      daysUntilWindowStart > UPCOMING_WINDOW_NUDGE_MAX_DAYS
    ) {
      return null;
    }
    return {
      kind: "upcoming_window",
      daysUntilWindowStart,
      windowStartDate: estimate.windowStartDate,
      windowEndDate: estimate.windowEndDate,
    };
  }

  if (status.windowState === "in_window") {
    return {
      kind: "in_window",
      windowStartDate: estimate.windowStartDate,
      windowEndDate: estimate.windowEndDate,
    };
  }

  const daysPastWindowEnd = status.daysPastWindowEnd;
  if (
    daysPastWindowEnd === null ||
    daysPastWindowEnd > PAST_WINDOW_NUDGE_MAX_DAYS
  ) {
    return null;
  }

  return {
    kind: "past_window",
    daysPastWindowEnd,
    windowStartDate: estimate.windowStartDate,
    windowEndDate: estimate.windowEndDate,
  };
}

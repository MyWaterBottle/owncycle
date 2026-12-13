/**
 * Pure Partner View derivations. Every helper takes "today" as an argument
 * (the server cannot know the viewer's local calendar day) and only reads what
 * `PartnerSummaryDto` / `PartnerDetailDto` already carry. Nothing here reads the
 * clock, invents a date, or derives a day number the owner did not share.
 */
import {
  addIsoDays,
  diffIsoDays,
  diffIsoDaysInclusive,
  enumerateIsoDates,
  formatUtcMonthDay,
  parseIsoDateToUtc,
} from "@/features/cycles/dates";
import {
  MAX_PERIOD_DAYS,
  type FlowLevelValue,
} from "@/features/cycles/period-schemas";
import type {
  PartnerDetailPeriodDto,
  PartnerSummaryDto,
} from "@/features/sharing/partner";

type PartnerCycleTiming = NonNullable<PartnerSummaryDto["cycleTiming"]>;
type PartnerEstimate = NonNullable<PartnerCycleTiming["estimate"]>;

export interface PartnerEstimateRange {
  windowStartDate: string;
  windowEndDate: string;
}

export type PartnerTimingState =
  | "in_period"
  | "upcoming"
  | "in_window"
  | "past_window"
  | "no_estimate";

export interface PartnerTimingVisual {
  state: PartnerTimingState;
  /** Never a period day count: the owner does not share a start date. */
  daysCount: number | null;
  progress: number;
  rangeLabel: string | null;
}

export interface PartnerCalendarDayInfo {
  flowLevel: FlowLevelValue | null;
  estimated: boolean;
}

/** Last calendar day the app accepts (dates.ts enforces the same 1900..2100). */
const MAX_SUPPORTED_ISO_DATE = "2100-12-31";

function isValidIso(value: string | undefined | null): value is string {
  return typeof value === "string" && parseIsoDateToUtc(value) !== null;
}

function clamp01(value: number): number {
  return Math.min(Math.max(value, 0), 1);
}

function usableRange(estimate: PartnerEstimate | null): PartnerEstimateRange | null {
  if (!estimate) return null;
  if (
    !isValidIso(estimate.windowStartDate) ||
    !isValidIso(estimate.windowEndDate) ||
    estimate.windowEndDate < estimate.windowStartDate
  ) {
    return null;
  }
  return {
    windowStartDate: estimate.windowStartDate,
    windowEndDate: estimate.windowEndDate,
  };
}

function formatRange(range: PartnerEstimateRange | null): string | null {
  if (!range) return null;
  return `${formatUtcMonthDay(range.windowStartDate)} – ${formatUtcMonthDay(range.windowEndDate)}`;
}

/**
 * Describes the shared timing signal. `progress` only measures the shared
 * estimate window; an ongoing period has no shared start date, so it pins the
 * ring at a fixed halfway state instead of inventing a day count.
 */
export function computePartnerTimingVisual(
  cycleTiming: PartnerCycleTiming | null | undefined,
  todayIso: string | null,
): PartnerTimingVisual {
  const range = usableRange(cycleTiming?.estimate ?? null);
  const rangeLabel = formatRange(range);

  if (cycleTiming?.inPeriod) {
    return {
      state: "in_period",
      daysCount: null,
      progress: 0.5,
      rangeLabel,
    };
  }

  if (!range) {
    return {
      state: "no_estimate",
      daysCount: null,
      progress: 0,
      rangeLabel: null,
    };
  }

  if (!isValidIso(todayIso)) {
    // Server snapshot / hydration: show the shared range with no countdown yet.
    return { state: "upcoming", daysCount: null, progress: 0, rangeLabel };
  }

  if (todayIso < range.windowStartDate) {
    return {
      state: "upcoming",
      daysCount: diffIsoDays(todayIso, range.windowStartDate),
      progress: 0,
      rangeLabel,
    };
  }

  if (todayIso <= range.windowEndDate) {
    const span = diffIsoDaysInclusive(
      range.windowStartDate,
      range.windowEndDate,
    );
    const elapsed = diffIsoDaysInclusive(range.windowStartDate, todayIso);
    return {
      state: "in_window",
      daysCount: elapsed,
      progress: span > 0 ? clamp01(elapsed / span) : 0,
      rangeLabel,
    };
  }

  return {
    state: "past_window",
    daysCount: diffIsoDays(range.windowEndDate, todayIso),
    progress: 1,
    rangeLabel,
  };
}

/** `addIsoDays` throws past 2100; the ongoing cap just stops at the last day. */
function addIsoDaysClamped(isoDate: string, deltaDays: number): string {
  try {
    return addIsoDays(isoDate, deltaDays);
  } catch (error) {
    if (error instanceof RangeError) {
      return MAX_SUPPORTED_ISO_DATE;
    }
    throw error;
  }
}

/**
 * Paints only the ranges the owner actually shared. `flowLevel` is attached
 * only when flow was shared; `estimated` is set only when an estimate exists,
 * so a dates-only viewer never sees a flow colour or a guessed day.
 */
export function buildPartnerCalendarDayMap(
  periods: readonly PartnerDetailPeriodDto[],
  estimate: PartnerEstimateRange | null,
  includeFlow: boolean,
  todayIso: string | null,
): Map<string, PartnerCalendarDayInfo> {
  const dayMap = new Map<string, PartnerCalendarDayInfo>();

  for (const period of periods) {
    const startDate = period.startDate;
    // Without a shared start date there is nothing to paint on a calendar.
    if (!isValidIso(startDate)) continue;

    const flowByDate = new Map<string, FlowLevelValue | null>();
    if (includeFlow) {
      for (const day of period.days ?? []) {
        if (isValidIso(day.date)) {
          flowByDate.set(day.date, day.flowLevel);
        }
      }
    }

    const dates = new Set<string>([startDate]);
    const endDate = period.endDate ?? null;

    if (isValidIso(endDate) && endDate >= startDate) {
      for (const date of enumerateIsoDates(startDate, endDate)) {
        dates.add(date);
      }
    } else if (endDate === null && isValidIso(todayIso) && todayIso >= startDate) {
      // An ongoing period has no shared end, so it is painted through today and
      // never past the same cap the API enforces on an open period.
      const capIso = addIsoDaysClamped(startDate, MAX_PERIOD_DAYS - 1);
      const lastIso = todayIso < capIso ? todayIso : capIso;
      for (const date of enumerateIsoDates(startDate, lastIso)) {
        dates.add(date);
      }
    }

    for (const date of flowByDate.keys()) {
      dates.add(date);
    }

    for (const date of dates) {
      dayMap.set(date, {
        flowLevel: includeFlow ? (flowByDate.get(date) ?? null) : null,
        estimated: false,
      });
    }
  }

  if (estimate) {
    for (const date of enumerateIsoDates(
      estimate.windowStartDate,
      estimate.windowEndDate,
    )) {
      if (dayMap.has(date)) continue;
      dayMap.set(date, { flowLevel: null, estimated: true });
    }
  }

  return dayMap;
}

/**
 * Month the calendar opens on: the viewer's current month once the browser date
 * is known, otherwise the newest shared cycle. Returns a UTC first-of-month.
 */
export function getPartnerCalendarInitialMonth(
  periods: readonly PartnerDetailPeriodDto[],
  todayIso: string | null,
): Date | null {
  const newestStartDate = periods.reduce<string | null>(
    (newest, period) =>
      isValidIso(period.startDate) &&
      (newest === null || period.startDate > newest)
        ? period.startDate
        : newest,
    null,
  );

  const anchor =
    isValidIso(todayIso) &&
    (newestStartDate === null || todayIso >= newestStartDate)
      ? todayIso
      : newestStartDate;

  const date = anchor === null ? null : parseIsoDateToUtc(anchor);
  if (!date) return null;
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
}

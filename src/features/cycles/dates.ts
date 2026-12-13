/**
 * Pure UTC calendar-date helpers for the strict `YYYY-MM-DD` contract
 * (docs/architecture.md). Dates never touch local time, so a user in any
 * timezone gets the same calendar day the API was told about.
 */

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;
const MIN_YEAR = 1900;
const MAX_YEAR = 2100;

/**
 * Parses `YYYY-MM-DD` to UTC midnight. Returns `null` for wrong formats,
 * out-of-range years, and impossible dates (`2026-02-31`, `2026-02-29`).
 */
export function parseIsoDateToUtc(value: string): Date | null {
  if (!ISO_DATE_PATTERN.test(value)) {
    return null;
  }

  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));

  if (year < MIN_YEAR || year > MAX_YEAR) {
    return null;
  }

  const date = new Date(Date.UTC(year, month - 1, day));
  // Round-trip catches rollover: Date.UTC(2026, 1, 31) becomes Mar 3.
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  return date;
}

export function isValidIsoDate(value: string): boolean {
  return parseIsoDateToUtc(value) !== null;
}

/** Serializes a UTC date back to `YYYY-MM-DD` (never local time). */
export function formatUtcDateToIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Inclusive day count, e.g. Dec 1 -> Dec 5 is 5 days. */
export function diffIsoDaysInclusive(startIso: string, endIso: string): number {
  const start = requireIsoDate(startIso);
  const end = requireIsoDate(endIso);
  return Math.round((end.getTime() - start.getTime()) / MS_PER_DAY) + 1;
}

/**
 * Elapsed day count, e.g. Jan 1 -> Jan 29 is 28 days. This is the
 * start-to-start distance between two cycles.
 */
export function diffIsoDays(startIso: string, endIso: string): number {
  const start = requireIsoDate(startIso);
  const end = requireIsoDate(endIso);
  return Math.round((end.getTime() - start.getTime()) / MS_PER_DAY);
}

/**
 * Pure UTC day arithmetic. Throws `RangeError` when the shifted date leaves
 * the 1900..2100 window the rest of the app treats as valid.
 */
export function addIsoDays(isoDate: string, deltaDays: number): string {
  const date = requireIsoDate(isoDate);
  if (!Number.isInteger(deltaDays)) {
    throw new RangeError("Invalid ISO calendar date.");
  }
  const shifted = new Date(date.getTime() + deltaDays * MS_PER_DAY);
  const shiftedIso = formatUtcDateToIso(shifted);
  requireIsoDate(shiftedIso);
  return shiftedIso;
}

/** Calendar dates are always formatted in UTC so no timezone shifts the day. */
const MONTH_DAY_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

/** Display form like "May 14". */
export function formatUtcMonthDay(isoDate: string): string {
  const date = parseIsoDateToUtc(isoDate);
  return date ? MONTH_DAY_FORMATTER.format(date) : isoDate;
}

/** Every calendar date from `startIso` to `endIso`, inclusive. */
export function enumerateIsoDates(startIso: string, endIso: string): string[] {
  const start = requireIsoDate(startIso);
  const end = requireIsoDate(endIso);
  const dates: string[] = [];

  for (let time = start.getTime(); time <= end.getTime(); time += MS_PER_DAY) {
    dates.push(formatUtcDateToIso(new Date(time)));
  }

  return dates;
}

function requireIsoDate(value: string): Date {
  const date = parseIsoDateToUtc(value);
  if (!date) {
    throw new RangeError("Invalid ISO calendar date.");
  }
  return date;
}

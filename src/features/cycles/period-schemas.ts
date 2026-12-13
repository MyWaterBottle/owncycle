import { z } from "zod";
import { diffIsoDaysInclusive, isValidIsoDate } from "./dates";

/** Inclusive span cap; also bounds the number of per-day rows (DoS guard). */
export const MAX_PERIOD_DAYS = 60;
export const MAX_PRIVATE_NOTE_LENGTH = 2000;

/** Strict calendar date; rejects `2026-02-31` and out-of-range years. */
export const isoDateSchema = z
  .string()
  .refine(isValidIsoDate, "Date must be a real calendar date in YYYY-MM-DD format");

export const periodIdParamSchema = z.uuid();

/**
 * `null` means "had flow" (the default for any day inside a logged period and
 * never stored); `NO_FLOW` is the explicit opt-out that overrides that default.
 */
export const flowLevelSchema = z.enum(["NO_FLOW", "LIGHT", "MEDIUM", "HEAVY"]);

export const periodDayInputSchema = z
  .object({
    date: isoDateSchema,
    flowLevel: flowLevelSchema.nullable(),
  })
  .strict();

/**
 * Optional owner-only note. The length cap is enforced *before* the
 * whitespace-normalizing transform so a huge whitespace-only payload is
 * rejected instead of silently collapsing to `null`. Whitespace-only input
 * normalizes to `null` so the database never stores an empty string;
 * meaningful text is preserved as-is.
 */
const privateNoteSchema = z
  .string()
  .max(
    MAX_PRIVATE_NOTE_LENGTH,
    `Private note must be ${MAX_PRIVATE_NOTE_LENGTH} characters or fewer`,
  )
  .transform((value) => (value.trim() === "" ? null : value))
  .nullable()
  .optional();

function addDuplicateDayIssues(
  days: ReadonlyArray<{ date: string }>,
  ctx: z.RefinementCtx,
): void {
  const seen = new Set<string>();
  days.forEach((day, index) => {
    if (seen.has(day.date)) {
      ctx.addIssue({
        code: "custom",
        message: "Duplicate day date",
        path: ["days", index, "date"],
      });
    }
    seen.add(day.date);
  });
}

function addClosedRangeIssues(
  startDate: string,
  endDate: string,
  ctx: z.RefinementCtx,
): void {
  if (endDate < startDate) {
    ctx.addIssue({
      code: "custom",
      message: "End date must be on or after the start date",
      path: ["endDate"],
    });
    return;
  }
  if (diffIsoDaysInclusive(startDate, endDate) > MAX_PERIOD_DAYS) {
    ctx.addIssue({
      code: "custom",
      message: `Periods cannot span more than ${MAX_PERIOD_DAYS} days`,
      path: ["endDate"],
    });
  }
}

export const createPeriodSchema = z
  .object({
    startDate: isoDateSchema,
    endDate: isoDateSchema.nullable().optional(),
    days: z.array(periodDayInputSchema).max(MAX_PERIOD_DAYS).optional(),
    privateNote: privateNoteSchema,
    includeLongGap: z.boolean().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const endDate = value.endDate ?? null;

    // Field-level refinements already report bad calendar dates; range math
    // must not run on impossible dates.
    const startIsValid = isValidIsoDate(value.startDate);
    const endIsValid = endDate === null || isValidIsoDate(endDate);

    if (endDate !== null && startIsValid && endIsValid) {
      addClosedRangeIssues(value.startDate, endDate, ctx);
    }

    if (!value.days) {
      return;
    }

    addDuplicateDayIssues(value.days, ctx);

    if (!startIsValid || !endIsValid) {
      return;
    }

    value.days.forEach((day, index) => {
      // The field-level schema already flags impossible dates; range math must
      // not run on them because `diffIsoDaysInclusive` throws RangeError.
      if (!isValidIsoDate(day.date)) {
        return;
      }

      if (day.date < value.startDate) {
        ctx.addIssue({
          code: "custom",
          message: "Day must be on or after the start date",
          path: ["days", index, "date"],
        });
        return;
      }

      if (endDate !== null) {
        if (day.date > endDate) {
          ctx.addIssue({
            code: "custom",
            message: "Day must be on or before the end date",
            path: ["days", index, "date"],
          });
        }
        return;
      }

      // Ongoing period: the implicit end is startDate + MAX_PERIOD_DAYS - 1.
      if (diffIsoDaysInclusive(value.startDate, day.date) > MAX_PERIOD_DAYS) {
        ctx.addIssue({
          code: "custom",
          message: `Day must be within ${MAX_PERIOD_DAYS} days of the start date`,
          path: ["days", index, "date"],
        });
      }
    });
  });

export const updatePeriodSchema = z
  .object({
    startDate: isoDateSchema.optional(),
    endDate: isoDateSchema.nullable().optional(),
    days: z.array(periodDayInputSchema).max(MAX_PERIOD_DAYS).optional(),
    privateNote: privateNoteSchema,
    includeLongGap: z.boolean().optional(),
    dayFlow: periodDayInputSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const hasAnyField =
      value.startDate !== undefined ||
      value.endDate !== undefined ||
      value.days !== undefined ||
      value.privateNote !== undefined ||
      value.includeLongGap !== undefined ||
      value.dayFlow !== undefined;

    if (!hasAnyField) {
      ctx.addIssue({
        code: "custom",
        message: "At least one field must be provided",
        path: [],
      });
    }

    if (
      value.dayFlow !== undefined &&
      (value.startDate !== undefined ||
        value.endDate !== undefined ||
        value.days !== undefined ||
        value.privateNote !== undefined ||
        value.includeLongGap !== undefined)
    ) {
      // Single-day flow must stay single-purpose: mixing it with a full update
      // would force the route off its summary-only path and decrypt the note.
      ctx.addIssue({
        code: "custom",
        message: "dayFlow must be sent on its own",
        path: ["dayFlow"],
      });
    }

    if (value.days) {
      addDuplicateDayIssues(value.days, ctx);
    }

    if (
      value.startDate !== undefined &&
      value.endDate !== undefined &&
      value.endDate !== null &&
      isValidIsoDate(value.startDate) &&
      isValidIsoDate(value.endDate)
    ) {
      addClosedRangeIssues(value.startDate, value.endDate, ctx);
    }
  });

export type PeriodDayInput = z.infer<typeof periodDayInputSchema>;
export type CreatePeriodInput = z.infer<typeof createPeriodSchema>;
export type UpdatePeriodInput = z.infer<typeof updatePeriodSchema>;
export type FlowLevelValue = z.infer<typeof flowLevelSchema>;

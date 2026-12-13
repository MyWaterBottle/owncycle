import { describe, expect, it } from "vitest";
import {
  createPeriodSchema,
  flowLevelSchema,
  MAX_PERIOD_DAYS,
  periodDayInputSchema,
  periodIdParamSchema,
  updatePeriodSchema,
} from "@/features/cycles/period-schemas";
import {
  diffIsoDaysInclusive,
  enumerateIsoDates,
  formatUtcDateToIso,
  isValidIsoDate,
  parseIsoDateToUtc,
} from "@/features/cycles/dates";

describe("ISO calendar date helpers", () => {
  it("accepts real dates, including leap years", () => {
    expect(isValidIsoDate("2026-12-12")).toBe(true);
    expect(isValidIsoDate("2024-02-29")).toBe(true);
    expect(isValidIsoDate("2000-02-29")).toBe(true);
    expect(isValidIsoDate("1900-01-01")).toBe(true);
    expect(isValidIsoDate("2100-12-31")).toBe(true);
  });

  it("rejects impossible dates and bad formats", () => {
    expect(isValidIsoDate("2026-02-31")).toBe(false);
    expect(isValidIsoDate("2026-02-29")).toBe(false);
    expect(isValidIsoDate("1900-02-29")).toBe(false);
    expect(isValidIsoDate("2026-13-01")).toBe(false);
    expect(isValidIsoDate("2026-00-10")).toBe(false);
    expect(isValidIsoDate("2026-1-1")).toBe(false);
    expect(isValidIsoDate("2026/01/01")).toBe(false);
    expect(isValidIsoDate("01-01-2026")).toBe(false);
    expect(isValidIsoDate("1899-12-31")).toBe(false);
    expect(isValidIsoDate("2101-01-01")).toBe(false);
  });

  it("parses to UTC midnight and formats back without timezone drift", () => {
    const date = parseIsoDateToUtc("2026-11-05");
    expect(date?.toISOString()).toBe("2026-11-05T00:00:00.000Z");
    expect(formatUtcDateToIso(date as Date)).toBe("2026-11-05");
    expect(parseIsoDateToUtc("2026-02-31")).toBeNull();
  });

  it("counts inclusive days and enumerates ranges", () => {
    expect(diffIsoDaysInclusive("2026-12-01", "2026-12-05")).toBe(5);
    expect(diffIsoDaysInclusive("2026-12-01", "2026-12-01")).toBe(1);
    expect(diffIsoDaysInclusive("2026-12-01", "2026-12-02")).toBe(2);
    expect(diffIsoDaysInclusive("2024-02-28", "2024-03-01")).toBe(3);

    expect(enumerateIsoDates("2026-12-01", "2026-12-03")).toEqual([
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
    ]);
    expect(enumerateIsoDates("2026-12-01", "2026-12-01")).toEqual([
      "2026-12-01",
    ]);
  });
});

describe("periodIdParamSchema", () => {
  it("accepts a UUID and rejects anything else", () => {
    expect(
      periodIdParamSchema.safeParse("11111111-1111-4111-8111-111111111111")
        .success,
    ).toBe(true);
    expect(periodIdParamSchema.safeParse("not-a-uuid").success).toBe(false);
    expect(periodIdParamSchema.safeParse("").success).toBe(false);
  });
});

describe("flowLevelSchema", () => {
  it("accepts only the supported enum values", () => {
    expect(flowLevelSchema.safeParse("NO_FLOW").success).toBe(true);
    expect(flowLevelSchema.safeParse("LIGHT").success).toBe(true);
    expect(flowLevelSchema.safeParse("MEDIUM").success).toBe(true);
    expect(flowLevelSchema.safeParse("HEAVY").success).toBe(true);
    expect(flowLevelSchema.safeParse("light").success).toBe(false);
    expect(flowLevelSchema.safeParse("NONE").success).toBe(false);
    expect(flowLevelSchema.safeParse("EXTREME").success).toBe(false);
  });

  it("does not accept null: had flow is the absent value, not an enum member", () => {
    expect(flowLevelSchema.safeParse(null).success).toBe(false);
  });
});

describe("periodDayInputSchema", () => {
  it("accepts a date with a flow level or null and rejects extra keys", () => {
    expect(
      periodDayInputSchema.safeParse({
        date: "2026-11-01",
        flowLevel: "MEDIUM",
      }).success,
    ).toBe(true);
    expect(
      periodDayInputSchema.safeParse({
        date: "2026-11-01",
        flowLevel: "NO_FLOW",
      }).success,
    ).toBe(true);
    expect(
      periodDayInputSchema.safeParse({ date: "2026-11-01", flowLevel: null })
        .success,
    ).toBe(true);
    expect(
      periodDayInputSchema.safeParse({
        date: "2026-11-01",
        flowLevel: "MEDIUM",
        mood: "happy",
      }).success,
    ).toBe(false);
  });

  it("rejects an unknown flow level", () => {
    expect(
      periodDayInputSchema.safeParse({ date: "2026-11-01", flowLevel: "NONE" })
        .success,
    ).toBe(false);
  });
});

describe("createPeriodSchema", () => {
  it("accepts a minimal ongoing period with only a start date", () => {
    const result = createPeriodSchema.safeParse({ startDate: "2026-11-01" });
    expect(result.success).toBe(true);
  });

  it("accepts a closed period with days inside the range", () => {
    const result = createPeriodSchema.safeParse({
      startDate: "2026-11-01",
      endDate: "2026-11-05",
      days: [
        { date: "2026-11-01", flowLevel: "MEDIUM" },
        { date: "2026-11-02", flowLevel: null },
      ],
      privateNote: "A note",
    });
    expect(result.success).toBe(true);
  });

  it("accepts all five flow states, including the null had-flow default", () => {
    const result = createPeriodSchema.safeParse({
      startDate: "2026-11-01",
      endDate: "2026-11-05",
      days: [
        { date: "2026-11-01", flowLevel: null },
        { date: "2026-11-02", flowLevel: "NO_FLOW" },
        { date: "2026-11-03", flowLevel: "LIGHT" },
        { date: "2026-11-04", flowLevel: "MEDIUM" },
        { date: "2026-11-05", flowLevel: "HEAVY" },
      ],
    });
    expect(result.success).toBe(true);
  });

  it("rejects a day whose flow level is not an Apple Health state", () => {
    const result = createPeriodSchema.safeParse({
      startDate: "2026-11-01",
      endDate: "2026-11-05",
      days: [{ date: "2026-11-01", flowLevel: "NONE" }],
    });
    expect(result.success).toBe(false);
  });

  it("rejects invalid calendar dates", () => {
    expect(
      createPeriodSchema.safeParse({ startDate: "2026-02-31" }).success,
    ).toBe(false);
    expect(
      createPeriodSchema.safeParse({ startDate: "2026-02-29" }).success,
    ).toBe(false);
    expect(
      createPeriodSchema.safeParse({
        startDate: "2026-02-01",
        endDate: "2026-02-30",
      }).success,
    ).toBe(false);
  });

  it("rejects endDate before startDate but allows the same day", () => {
    expect(
      createPeriodSchema.safeParse({
        startDate: "2026-11-05",
        endDate: "2026-11-04",
      }).success,
    ).toBe(false);
    expect(
      createPeriodSchema.safeParse({
        startDate: "2026-11-05",
        endDate: "2026-11-05",
      }).success,
    ).toBe(true);
  });

  it("caps the inclusive span at MAX_PERIOD_DAYS", () => {
    // 2026-01-01 through 2026-03-01 is exactly 60 inclusive days.
    expect(
      createPeriodSchema.safeParse({
        startDate: "2026-01-01",
        endDate: "2026-03-01",
      }).success,
    ).toBe(true);
    expect(
      createPeriodSchema.safeParse({
        startDate: "2026-01-01",
        endDate: "2026-03-02",
      }).success,
    ).toBe(false);
    expect(MAX_PERIOD_DAYS).toBe(60);
  });

  it("rejects duplicate or out-of-range days", () => {
    expect(
      createPeriodSchema.safeParse({
        startDate: "2026-11-01",
        endDate: "2026-11-05",
        days: [
          { date: "2026-11-01", flowLevel: "LIGHT" },
          { date: "2026-11-01", flowLevel: "HEAVY" },
        ],
      }).success,
    ).toBe(false);

    expect(
      createPeriodSchema.safeParse({
        startDate: "2026-11-01",
        endDate: "2026-11-05",
        days: [{ date: "2026-10-31", flowLevel: "LIGHT" }],
      }).success,
    ).toBe(false);

    expect(
      createPeriodSchema.safeParse({
        startDate: "2026-11-01",
        endDate: "2026-11-05",
        days: [{ date: "2026-11-06", flowLevel: "LIGHT" }],
      }).success,
    ).toBe(false);
  });

  it("bounds ongoing-period days by MAX_PERIOD_DAYS", () => {
    expect(
      createPeriodSchema.safeParse({
        startDate: "2026-01-01",
        days: [{ date: "2026-03-01", flowLevel: "LIGHT" }],
      }).success,
    ).toBe(true);
    expect(
      createPeriodSchema.safeParse({
        startDate: "2026-01-01",
        days: [{ date: "2026-03-02", flowLevel: "LIGHT" }],
      }).success,
    ).toBe(false);
  });

  it("rejects more than MAX_PERIOD_DAYS day entries", () => {
    const days = enumerateIsoDates("2026-01-01", "2026-03-02").map((date) => ({
      date,
      flowLevel: null,
    }));
    expect(days).toHaveLength(61);
    expect(
      createPeriodSchema.safeParse({ startDate: "2026-01-01", days }).success,
    ).toBe(false);
  });

  it("rejects unknown fields", () => {
    expect(
      createPeriodSchema.safeParse({
        startDate: "2026-11-01",
        userId: "11111111-1111-4111-8111-111111111111",
      }).success,
    ).toBe(false);
  });

  it("accepts a boolean includeLongGap and rejects non-booleans", () => {
    const accepted = createPeriodSchema.safeParse({
      startDate: "2026-11-01",
      includeLongGap: true,
    });
    expect(accepted.success).toBe(true);
    if (accepted.success) {
      expect(accepted.data.includeLongGap).toBe(true);
    }

    expect(
      createPeriodSchema.safeParse({
        startDate: "2026-11-01",
        includeLongGap: false,
      }).success,
    ).toBe(true);

    for (const includeLongGap of ["yes", 1, null, {}]) {
      expect(
        createPeriodSchema.safeParse({ startDate: "2026-11-01", includeLongGap })
          .success,
      ).toBe(false);
    }
  });

  it("normalizes whitespace-only notes to null and caps note length", () => {
    const blank = createPeriodSchema.safeParse({
      startDate: "2026-11-01",
      privateNote: "   \n\t ",
    });
    expect(blank.success).toBe(true);
    if (blank.success) {
      expect(blank.data.privateNote).toBeNull();
    }

    const meaningful = createPeriodSchema.safeParse({
      startDate: "2026-11-01",
      privateNote: "  keep formatting  ",
    });
    expect(meaningful.success).toBe(true);
    if (meaningful.success) {
      expect(meaningful.data.privateNote).toBe("  keep formatting  ");
    }

    expect(
      createPeriodSchema.safeParse({
        startDate: "2026-11-01",
        privateNote: "a".repeat(2000),
      }).success,
    ).toBe(true);
    expect(
      createPeriodSchema.safeParse({
        startDate: "2026-11-01",
        privateNote: "a".repeat(2001),
      }).success,
    ).toBe(false);
    expect(
      createPeriodSchema.safeParse({
        startDate: "2026-11-01",
        privateNote: null,
      }).success,
    ).toBe(true);
  });

  it("rejects a whitespace-only note over the cap instead of normalizing it", () => {
    expect(
      createPeriodSchema.safeParse({
        startDate: "2026-11-01",
        privateNote: " ".repeat(2001),
      }).success,
    ).toBe(false);

    // Right at the cap the whitespace still normalizes to null.
    const atCap = createPeriodSchema.safeParse({
      startDate: "2026-11-01",
      privateNote: " ".repeat(2000),
    });
    expect(atCap.success).toBe(true);
    if (atCap.success) {
      expect(atCap.data.privateNote).toBeNull();
    }
  });

  it("does not throw on an invalid calendar date inside an ongoing period's days", () => {
    const result = createPeriodSchema.safeParse({
      startDate: "2026-01-01",
      endDate: null,
      days: [{ date: "2026-02-31", flowLevel: "HEAVY" }],
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(
        result.error.issues.some(
          (issue) => issue.path.join(".") === "days.0.date",
        ),
      ).toBe(true);
    }
  });

  it("accepts boundary years and real leap days, rejecting the rest", () => {
    for (const startDate of ["1900-01-01", "2100-12-31", "2000-02-29"]) {
      expect(createPeriodSchema.safeParse({ startDate }).success).toBe(true);
    }
    for (const startDate of [
      "1899-12-31",
      "2101-01-01",
      "1900-02-29",
      "2100-02-29",
    ]) {
      expect(createPeriodSchema.safeParse({ startDate }).success).toBe(false);
    }
  });
});

describe("updatePeriodSchema", () => {
  it("requires at least one field", () => {
    expect(updatePeriodSchema.safeParse({}).success).toBe(false);
  });

  it("accepts partial updates", () => {
    expect(
      updatePeriodSchema.safeParse({ startDate: "2026-11-01" }).success,
    ).toBe(true);
    expect(
      updatePeriodSchema.safeParse({ endDate: null }).success,
    ).toBe(true);
    expect(
      updatePeriodSchema.safeParse({ privateNote: "updated" }).success,
    ).toBe(true);
    expect(
      updatePeriodSchema.safeParse({ privateNote: null }).success,
    ).toBe(true);
  });

  it("accepts includeLongGap as the only update field", () => {
    expect(updatePeriodSchema.safeParse({ includeLongGap: true }).success).toBe(
      true,
    );
    expect(updatePeriodSchema.safeParse({ includeLongGap: false }).success).toBe(
      true,
    );
    expect(
      updatePeriodSchema.safeParse({ includeLongGap: "true" }).success,
    ).toBe(false);
  });

  it("rejects duplicate days", () => {
    expect(
      updatePeriodSchema.safeParse({
        days: [
          { date: "2026-11-01", flowLevel: "LIGHT" },
          { date: "2026-11-01", flowLevel: "MEDIUM" },
        ],
      }).success,
    ).toBe(false);
  });

  it("rejects endDate before startDate or a span over MAX_PERIOD_DAYS", () => {
    expect(
      updatePeriodSchema.safeParse({
        startDate: "2026-11-05",
        endDate: "2026-11-04",
      }).success,
    ).toBe(false);
    expect(
      updatePeriodSchema.safeParse({
        startDate: "2026-01-01",
        endDate: "2026-03-02",
      }).success,
    ).toBe(false);
  });

  it("rejects unknown fields", () => {
    expect(
      updatePeriodSchema.safeParse({ privateNoteEncrypted: "ciphertext" })
        .success,
    ).toBe(false);
  });
});

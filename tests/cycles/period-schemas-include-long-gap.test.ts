import { describe, expect, it } from "vitest";
import {
  createPeriodSchema,
  updatePeriodSchema,
} from "@/features/cycles/period-schemas";

/** Every value a JSON client could realistically send instead of a boolean. */
const NON_BOOLEAN_VALUES: ReadonlyArray<[string, unknown]> = [
  ["string \"true\"", "true"],
  ["string \"false\"", "false"],
  ["number 1", 1],
  ["number 0", 0],
  ["null", null],
  ["empty object", {}],
  ["array", [true]],
  ["empty string", ""],
];

describe("createPeriodSchema includeLongGap validation", () => {
  it("accepts only real booleans and passes them through untouched", () => {
    const enabled = createPeriodSchema.parse({
      startDate: "2026-11-01",
      includeLongGap: true,
    });
    expect(enabled.includeLongGap).toBe(true);

    const disabled = createPeriodSchema.parse({
      startDate: "2026-11-01",
      includeLongGap: false,
    });
    expect(disabled.includeLongGap).toBe(false);
  });

  it("leaves the field absent when the client omits it", () => {
    // The service defaults a missing flag to false; a truthy default here would
    // silently include long gaps the owner never confirmed.
    const parsed = createPeriodSchema.parse({ startDate: "2026-11-01" });
    expect(parsed.includeLongGap).toBeUndefined();
  });

  it.each([...NON_BOOLEAN_VALUES])("rejects %s", (_label, includeLongGap) => {
    const result = createPeriodSchema.safeParse({
      startDate: "2026-11-01",
      includeLongGap,
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(
        result.error.issues.some(
          (issue) => issue.path.join(".") === "includeLongGap",
        ),
      ).toBe(true);
    }
  });

  it("rejects unknown keys smuggled alongside a valid flag", () => {
    for (const payload of [
      { startDate: "2026-11-01", includeLongGap: true, userId: "someone-else" },
      { startDate: "2026-11-01", includeLongGap: true, privateNoteEncrypted: "v1:a:b:c" },
      { startDate: "2026-11-01", includeLongGap: true, isLongGap: true },
      { startDate: "2026-11-01", includeLongGap: true, createdAt: "2026-01-01" },
    ]) {
      expect(createPeriodSchema.safeParse(payload).success).toBe(false);
    }
  });

  it("still validates the rest of the payload when the flag is present", () => {
    expect(
      createPeriodSchema.safeParse({
        startDate: "2026-02-31",
        includeLongGap: true,
      }).success,
    ).toBe(false);
    expect(
      createPeriodSchema.safeParse({
        startDate: "2026-11-01",
        endDate: "2026-11-05",
        includeLongGap: true,
      }).success,
    ).toBe(true);
    expect(
      createPeriodSchema.safeParse({
        startDate: "2026-01-01",
        endDate: "2026-03-02",
        includeLongGap: true,
      }).success,
    ).toBe(false);
  });
});

describe("updatePeriodSchema includeLongGap validation", () => {
  it("accepts either boolean as the only field", () => {
    expect(updatePeriodSchema.parse({ includeLongGap: true })).toEqual({
      includeLongGap: true,
    });
    expect(updatePeriodSchema.parse({ includeLongGap: false })).toEqual({
      includeLongGap: false,
    });
  });

  it.each([...NON_BOOLEAN_VALUES])("rejects %s", (_label, includeLongGap) => {
    const result = updatePeriodSchema.safeParse({ includeLongGap });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(
        result.error.issues.some(
          (issue) => issue.path.join(".") === "includeLongGap",
        ),
      ).toBe(true);
    }
  });

  it("treats an explicit undefined as no field at all", () => {
    // JSON cannot carry undefined, but an internal caller can: it must not count
    // as "one field provided" and slip an empty update through.
    expect(updatePeriodSchema.safeParse({ includeLongGap: undefined }).success).toBe(
      false,
    );
    expect(updatePeriodSchema.safeParse({ includeLongGap: undefined }).success).toBe(
      updatePeriodSchema.safeParse({}).success,
    );
  });

  it("rejects unknown keys smuggled alongside a valid flag", () => {
    for (const payload of [
      { includeLongGap: true, userId: "someone-else" },
      { includeLongGap: true, privateNoteEncrypted: "v1:a:b:c" },
      { includeLongGap: true, isLongGap: true },
      { includeLongGap: true, periodId: "11111111-1111-4111-8111-111111111111" },
    ]) {
      expect(updatePeriodSchema.safeParse(payload).success).toBe(false);
    }
  });

  it("allows the flag together with other real fields", () => {
    const parsed = updatePeriodSchema.parse({
      startDate: "2026-11-02",
      endDate: null,
      includeLongGap: true,
    });

    expect(parsed).toEqual({
      startDate: "2026-11-02",
      endDate: null,
      includeLongGap: true,
    });
  });

  it("still rejects impossible dates and inverted ranges next to the flag", () => {
    expect(
      updatePeriodSchema.safeParse({
        startDate: "2026-02-31",
        includeLongGap: true,
      }).success,
    ).toBe(false);
    expect(
      updatePeriodSchema.safeParse({
        startDate: "2026-11-05",
        endDate: "2026-11-04",
        includeLongGap: true,
      }).success,
    ).toBe(false);
    expect(
      updatePeriodSchema.safeParse({
        startDate: "2026-01-01",
        endDate: "2026-03-02",
        includeLongGap: true,
      }).success,
    ).toBe(false);
  });
});

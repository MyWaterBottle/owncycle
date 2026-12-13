import { describe, expect, it } from "vitest";
import { updatePeriodSchema } from "@/features/cycles/period-schemas";

function errorPaths(payload: unknown): string[] {
  const parsed = updatePeriodSchema.safeParse(payload);
  if (parsed.success) {
    return [];
  }
  return parsed.error.issues.map((issue) => issue.path.join("."));
}

describe("updatePeriodSchema dayFlow", () => {
  it("accepts a single-day flow update on its own", () => {
    const parsed = updatePeriodSchema.safeParse({
      dayFlow: { date: "2026-12-12", flowLevel: "MEDIUM" },
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.dayFlow).toEqual({
        date: "2026-12-12",
        flowLevel: "MEDIUM",
      });
    }
  });

  it("accepts clearing a day back to the Had flow default", () => {
    const parsed = updatePeriodSchema.safeParse({
      dayFlow: { date: "2026-12-12", flowLevel: null },
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.dayFlow?.flowLevel).toBeNull();
    }
  });

  it("accepts NO_FLOW as an explicit level", () => {
    const parsed = updatePeriodSchema.safeParse({
      dayFlow: { date: "2026-12-12", flowLevel: "NO_FLOW" },
    });

    expect(parsed.success).toBe(true);
  });

  it("rejects a dayFlow combined with a full days array", () => {
    const paths = errorPaths({
      dayFlow: { date: "2026-12-12", flowLevel: "LIGHT" },
      days: [{ date: "2026-12-12", flowLevel: "LIGHT" }],
    });

    expect(paths).toContain("dayFlow");
  });

  it("rejects a dayFlow combined with a start or end date", () => {
    const withStart = errorPaths({
      dayFlow: { date: "2026-12-12", flowLevel: "LIGHT" },
      startDate: "2026-12-01",
    });
    const withEnd = errorPaths({
      dayFlow: { date: "2026-12-12", flowLevel: "LIGHT" },
      endDate: null,
    });

    expect(withStart).toContain("dayFlow");
    expect(withEnd).toContain("dayFlow");
  });

  it("rejects a dayFlow combined with a private note or the gap flag", () => {
    const withNote = errorPaths({
      dayFlow: { date: "2026-12-12", flowLevel: "LIGHT" },
      privateNote: "Some text",
    });
    const withFlag = errorPaths({
      dayFlow: { date: "2026-12-12", flowLevel: "LIGHT" },
      includeLongGap: true,
    });

    expect(withNote).toContain("dayFlow");
    expect(withFlag).toContain("dayFlow");
  });

  it("rejects an impossible date inside dayFlow", () => {
    expect(
      errorPaths({ dayFlow: { date: "2026-02-31", flowLevel: "LIGHT" } }),
    ).toContain("dayFlow.date");
  });

  it("rejects an unknown flow level and unknown keys", () => {
    expect(
      errorPaths({ dayFlow: { date: "2026-12-12", flowLevel: "NONE" } }),
    ).toContain("dayFlow.flowLevel");

    expect(
      errorPaths({
        dayFlow: { date: "2026-12-12", flowLevel: "LIGHT", extra: true },
      }),
    ).toContain("dayFlow");
  });

  it("still rejects an entirely empty payload", () => {
    expect(errorPaths({})).toContain("");
  });

  it("still accepts a normal multi-field update without dayFlow", () => {
    const parsed = updatePeriodSchema.safeParse({
      startDate: "2026-12-01",
      endDate: "2026-12-05",
      days: [{ date: "2026-12-01", flowLevel: "HEAVY" }],
      privateNote: "Note",
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.dayFlow).toBeUndefined();
    }
  });
});

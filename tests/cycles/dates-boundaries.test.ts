import { describe, expect, it } from "vitest";
import {
  addIsoDays,
  diffIsoDays,
  diffIsoDaysInclusive,
  enumerateIsoDates,
  formatUtcMonthDay,
  isValidIsoDate,
  parseIsoDateToUtc,
} from "@/features/cycles/dates";

describe("diffIsoDays adversarial boundaries", () => {
  it("counts leap-day and non-leap-February transitions identically", () => {
    expect(diffIsoDays("2024-02-28", "2024-02-29")).toBe(1);
    expect(diffIsoDays("2024-02-29", "2024-03-01")).toBe(1);
    expect(diffIsoDays("2024-01-01", "2024-02-29")).toBe(59);
    expect(diffIsoDays("2026-02-28", "2026-03-01")).toBe(1);
    // 2026 is not a leap year, so Jan 1 -> Mar 1 is one day shorter than 2024.
    expect(diffIsoDays("2026-01-01", "2026-03-01")).toBe(59);
  });

  it("handles year rollovers in both directions", () => {
    expect(diffIsoDays("2026-12-30", "2027-01-04")).toBe(5);
    expect(diffIsoDays("2026-12-31", "2027-01-01")).toBe(1);
    expect(diffIsoDays("2026-01-02", "2025-12-28")).toBe(-5);
    expect(diffIsoDays("2027-01-01", "2026-12-31")).toBe(-1);
  });

  it("is antisymmetric across the whole supported year window", () => {
    const forward = diffIsoDays("1900-01-01", "2100-12-31");
    const backward = diffIsoDays("2100-12-31", "1900-01-01");

    expect(forward).toBe(-backward);
    expect(forward).toBeGreaterThan(73_000);
    // Round-tripping through addIsoDays must land exactly on the end date.
    expect(addIsoDays("1900-01-01", forward)).toBe("2100-12-31");
    expect(addIsoDays("2100-12-31", backward)).toBe("1900-01-01");
  });

  it("returns 0 for the same day and throws on impossible dates", () => {
    expect(diffIsoDays("2024-02-29", "2024-02-29")).toBe(0);
    expect(() => diffIsoDays("2026-02-29", "2026-03-01")).toThrow(RangeError);
    expect(() => diffIsoDays("2026-01-01", "2026-02-30")).toThrow(RangeError);
    expect(() => diffIsoDays("2101-01-01", "2101-01-02")).toThrow(RangeError);
  });

  it("reports a negative inclusive span instead of clamping to zero", () => {
    // The schema guards this order; the helper itself must stay arithmetic-pure.
    expect(diffIsoDaysInclusive("2026-12-05", "2026-12-01")).toBe(-3);
    expect(diffIsoDaysInclusive("2026-12-01", "2026-12-01")).toBe(1);
    expect(diffIsoDaysInclusive("2024-02-28", "2024-03-01")).toBe(3);
  });
});

describe("addIsoDays adversarial boundaries", () => {
  it("crosses leap days and month ends", () => {
    expect(addIsoDays("2024-02-29", 1)).toBe("2024-03-01");
    expect(addIsoDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(addIsoDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(addIsoDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addIsoDays("2026-01-31", 1)).toBe("2026-02-01");
    expect(addIsoDays("2026-04-30", 1)).toBe("2026-05-01");
  });

  it("crosses year boundaries in both directions", () => {
    expect(addIsoDays("2026-12-30", 5)).toBe("2027-01-04");
    expect(addIsoDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addIsoDays("2026-01-02", -5)).toBe("2025-12-28");
    expect(addIsoDays("2025-12-31", 1)).toBe("2026-01-01");
  });

  it("throws RangeError when the shift leaves the 1900..2100 window", () => {
    expect(() => addIsoDays("1900-01-01", -1)).toThrow(RangeError);
    expect(() => addIsoDays("2100-12-31", 1)).toThrow(RangeError);
    // A shift that stays inside the window but overshoots a leap day is fine.
    expect(addIsoDays("1900-01-01", 0)).toBe("1900-01-01");
    expect(addIsoDays("2100-12-31", 0)).toBe("2100-12-31");
    expect(addIsoDays("2100-12-30", 1)).toBe("2100-12-31");
  });

  it("rejects non-integer and non-finite deltas instead of producing NaN dates", () => {
    for (const delta of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      1.5,
      -0.5,
      1e-9,
    ]) {
      expect(() => addIsoDays("2026-01-01", delta)).toThrow(RangeError);
    }

    // A numeric string is not an integer at runtime even though TypeScript says so.
    expect(() =>
      addIsoDays("2026-01-01", "5" as unknown as number),
    ).toThrow(RangeError);

    // -0 is an integer and must be a harmless no-op.
    expect(addIsoDays("2026-01-01", -0)).toBe("2026-01-01");
  });

  it("throws RangeError for an absurd delta rather than returning garbage", () => {
    expect(() =>
      addIsoDays("2026-01-01", Number.MAX_SAFE_INTEGER),
    ).toThrow(RangeError);
  });

  it("throws on an impossible or out-of-range base date", () => {
    expect(() => addIsoDays("2026-02-30", 1)).toThrow(RangeError);
    expect(() => addIsoDays("1899-12-31", 1)).toThrow(RangeError);
    expect(() => addIsoDays("", 1)).toThrow(RangeError);
  });
});

describe("formatUtcMonthDay boundaries", () => {
  it("formats leap days and the extreme supported years in UTC", () => {
    expect(formatUtcMonthDay("2024-02-29")).toBe("Feb 29");
    expect(formatUtcMonthDay("1900-01-01")).toBe("Jan 1");
    expect(formatUtcMonthDay("2100-12-31")).toBe("Dec 31");
    expect(formatUtcMonthDay("2026-01-01")).toBe("Jan 1");
  });

  it("echoes invalid input instead of throwing inside a render", () => {
    expect(formatUtcMonthDay("2026-02-31")).toBe("2026-02-31");
    expect(formatUtcMonthDay("not-a-date")).toBe("not-a-date");
    expect(formatUtcMonthDay("2101-01-01")).toBe("2101-01-01");
  });
});

describe("parseIsoDateToUtc / enumerateIsoDates boundaries", () => {
  it("rejects the not-a-leap-year 2100 February 29th but accepts 2000's", () => {
    expect(isValidIsoDate("2000-02-29")).toBe(true);
    expect(isValidIsoDate("2100-02-29")).toBe(false);
    expect(isValidIsoDate("1900-02-29")).toBe(false);
    expect(parseIsoDateToUtc("2100-02-29")).toBeNull();
  });

  it("returns an empty range when the bounds are reversed", () => {
    expect(enumerateIsoDates("2026-12-05", "2026-12-01")).toEqual([]);
    expect(enumerateIsoDates("2026-12-01", "2026-12-01")).toEqual([
      "2026-12-01",
    ]);
  });

  it("enumerates across a leap day and a year boundary in order", () => {
    expect(enumerateIsoDates("2024-02-28", "2024-03-01")).toEqual([
      "2024-02-28",
      "2024-02-29",
      "2024-03-01",
    ]);
    expect(enumerateIsoDates("2026-12-31", "2027-01-02")).toEqual([
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);
  });

  it("bounds a 60-day enumeration at exactly 60 entries", () => {
    const sixty = enumerateIsoDates("2026-01-01", "2026-03-01");
    expect(sixty).toHaveLength(60);
    expect(sixty[0]).toBe("2026-01-01");
    expect(sixty[59]).toBe("2026-03-01");
  });
});

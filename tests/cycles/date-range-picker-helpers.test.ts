import { describe, expect, it } from "vitest";
import {
  formatIsoDateLabel,
  isoSelectionFromRange,
  presetLastFiveDays,
  presetStartedToday,
  rangeDayFillClasses,
  shiftIsoDays,
  summarizeSelection,
} from "@/features/cycles/cycle-date-range-picker";

const utc = (iso: string): Date => {
  const date = new Date(`${iso}T00:00:00.000Z`);
  return date;
};

describe("picker date labels", () => {
  it("formats a calendar date in UTC, never the local zone", () => {
    expect(formatIsoDateLabel("2024-03-01")).toBe("Mar 1, 2024");
    expect(formatIsoDateLabel("2026-12-31")).toBe("Dec 31, 2026");
  });

  it("returns null for dates that do not exist", () => {
    expect(formatIsoDateLabel("")).toBeNull();
    expect(formatIsoDateLabel("2026-02-31")).toBeNull();
    expect(formatIsoDateLabel("2026-1-1")).toBeNull();
  });

  it("shifts by whole days across month and year boundaries", () => {
    expect(shiftIsoDays("2026-12-12", -4)).toBe("2026-12-08");
    expect(shiftIsoDays("2026-01-02", -4)).toBe("2025-12-29");
    expect(shiftIsoDays("2024-03-01", 1)).toBe("2024-03-02");
    expect(shiftIsoDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(shiftIsoDays("2023-02-28", 1)).toBe("2023-03-01");
  });

  it("refuses to shift an invalid date", () => {
    expect(shiftIsoDays("", 1)).toBeNull();
    expect(shiftIsoDays("2026-13-01", 1)).toBeNull();
  });
});

describe("quick-entry presets", () => {
  it("starts today with an open end", () => {
    expect(presetStartedToday("2026-12-12")).toEqual({
      startDate: "2026-12-12",
      endDate: "",
      isOngoing: true,
    });
  });

  it("covers the last five days inclusive, ending today", () => {
    expect(presetLastFiveDays("2026-12-12")).toEqual({
      startDate: "2026-12-08",
      endDate: "2026-12-12",
      isOngoing: false,
    });
  });

  it("returns null when the browser date is missing or invalid", () => {
    expect(presetStartedToday("")).toBeNull();
    expect(presetStartedToday("not-a-date")).toBeNull();
    expect(presetLastFiveDays("")).toBeNull();
    expect(presetLastFiveDays("2026-02-30")).toBeNull();
  });
});

describe("DayPicker range to ISO dates", () => {
  it("maps a closed range to start and end", () => {
    expect(
      isoSelectionFromRange({ from: utc("2024-03-01"), to: utc("2024-03-05") }),
    ).toEqual({ startDate: "2024-03-01", endDate: "2024-03-05" });
  });

  it("keeps a one-day range closed", () => {
    expect(
      isoSelectionFromRange({ from: utc("2024-03-01"), to: utc("2024-03-01") }),
    ).toEqual({ startDate: "2024-03-01", endDate: "2024-03-01" });
  });

  it("leaves the end empty while the range is still open", () => {
    expect(
      isoSelectionFromRange({ from: utc("2024-03-01"), to: undefined }),
    ).toEqual({ startDate: "2024-03-01", endDate: "" });
  });

  it("ignores a cleared selection", () => {
    expect(isoSelectionFromRange(undefined)).toBeNull();
    expect(isoSelectionFromRange({ from: undefined, to: undefined })).toBeNull();
  });
});

describe("selection summary", () => {
  it("labels an empty selection", () => {
    expect(
      summarizeSelection({ startDate: "", endDate: "", isOngoing: true }),
    ).toEqual({
      startLabel: "Tap a day",
      endLabel: "Ongoing",
      durationLabel: "No dates yet",
    });
  });

  it("labels an ongoing period without inventing an end day", () => {
    expect(
      summarizeSelection({
        startDate: "2024-03-01",
        endDate: "",
        isOngoing: true,
      }),
    ).toEqual({
      startLabel: "Mar 1, 2024",
      endLabel: "Ongoing",
      durationLabel: "Ongoing",
    });
  });

  it("counts an inclusive closed range", () => {
    expect(
      summarizeSelection({
        startDate: "2024-03-01",
        endDate: "2024-03-05",
        isOngoing: false,
      }),
    ).toEqual({
      startLabel: "Mar 1, 2024",
      endLabel: "Mar 5, 2024",
      durationLabel: "5 days",
    });
  });

  it("uses the singular for a one-day period", () => {
    expect(
      summarizeSelection({
        startDate: "2024-03-01",
        endDate: "2024-03-01",
        isOngoing: false,
      }).durationLabel,
    ).toBe("1 day");
  });

  it("asks for the missing end day instead of a bogus length", () => {
    expect(
      summarizeSelection({
        startDate: "2024-03-01",
        endDate: "",
        isOngoing: false,
      }),
    ).toEqual({
      startLabel: "Mar 1, 2024",
      endLabel: "Tap end day",
      durationLabel: "No end yet",
    });
  });

  it("does not report a length for an inverted range", () => {
    expect(
      summarizeSelection({
        startDate: "2024-03-05",
        endDate: "2024-03-01",
        isOngoing: false,
      }).durationLabel,
    ).toBe("No end yet");
  });
});

describe("range day fills", () => {
  it("paints a picked day that has no chip yet as the had-flow default", () => {
    expect(rangeDayFillClasses(undefined)).toBe(rangeDayFillClasses(null));
    expect(rangeDayFillClasses(undefined)).toContain("bg-flow-had-bg");
    expect(rangeDayFillClasses(undefined)).toContain("text-flow-had-ink");
  });

  it("paints each stored flow state with its own red gradient step", () => {
    expect(rangeDayFillClasses("NO_FLOW")).toContain("bg-flow-none-bg");
    expect(rangeDayFillClasses("NO_FLOW")).toContain("border-dashed");
    expect(rangeDayFillClasses("LIGHT")).toContain("bg-flow-light-bg");
    expect(rangeDayFillClasses("MEDIUM")).toContain("bg-flow-medium-bg");
    expect(rangeDayFillClasses("HEAVY")).toContain("bg-flow-heavy-bg");
  });
});

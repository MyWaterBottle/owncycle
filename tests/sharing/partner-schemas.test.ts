import { describe, expect, it } from "vitest";
import {
  DEFAULT_SHARING_PREFERENCES,
  hasAnySharingEnabled,
  isPartnerDetailAvailable,
  relationshipIdParamSchema,
  updateSharingPreferencesSchema,
  type SharingPreferencesDto,
} from "@/features/sharing/partner-schemas";

const UUID = "11111111-1111-4111-8111-111111111111";

function prefs(
  overrides: Partial<SharingPreferencesDto> = {},
): SharingPreferencesDto {
  return { ...DEFAULT_SHARING_PREFERENCES, ...overrides };
}

describe("DEFAULT_SHARING_PREFERENCES", () => {
  it("starts every toggle OFF", () => {
    expect(DEFAULT_SHARING_PREFERENCES).toEqual({
      shareCycleTiming: false,
      shareHeavyFlowHeadsUp: false,
      shareDetailView: false,
      shareDetailDates: false,
      shareDetailFlow: false,
    });
  });
});

describe("relationshipIdParamSchema", () => {
  it("accepts a uuid", () => {
    expect(relationshipIdParamSchema.safeParse(UUID).success).toBe(true);
  });

  it("lowercases an uppercase uuid because ids are stored as TEXT", () => {
    const parsed = relationshipIdParamSchema.safeParse(UUID.toUpperCase());
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toBe(UUID);
    }
  });

  it.each([
    ["empty", ""],
    ["not a uuid", "not-a-uuid"],
    ["trailing content", `${UUID}x`],
    ["sql-ish payload", "' OR 1=1 --"],
  ])("rejects a %s id", (_label, value) => {
    expect(relationshipIdParamSchema.safeParse(value).success).toBe(false);
  });

  it("rejects non-strings", () => {
    expect(relationshipIdParamSchema.safeParse(42).success).toBe(false);
    expect(relationshipIdParamSchema.safeParse(null).success).toBe(false);
    expect(relationshipIdParamSchema.safeParse(undefined).success).toBe(false);
    expect(relationshipIdParamSchema.safeParse([UUID]).success).toBe(false);
  });
});

describe("updateSharingPreferencesSchema", () => {
  it.each([
    "shareCycleTiming",
    "shareHeavyFlowHeadsUp",
    "shareDetailView",
    "shareDetailDates",
    "shareDetailFlow",
  ] as const)("accepts a single %s patch", (field) => {
    const parsed = updateSharingPreferencesSchema.safeParse({ [field]: true });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({ [field]: true });
    }
  });

  it("accepts several toggles in one patch", () => {
    const parsed = updateSharingPreferencesSchema.safeParse({
      shareDetailView: true,
      shareDetailDates: true,
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({
        shareDetailView: true,
        shareDetailDates: true,
      });
    }
  });

  it("rejects an empty patch so a no-op write cannot spam the audit chain", () => {
    expect(updateSharingPreferencesSchema.safeParse({}).success).toBe(false);
  });

  it("rejects unknown keys", () => {
    expect(
      updateSharingPreferencesSchema.safeParse({ shareEverything: true })
        .success,
    ).toBe(false);
    expect(
      updateSharingPreferencesSchema.safeParse({
        shareCycleTiming: true,
        ownerId: UUID,
      }).success,
    ).toBe(false);
  });

  it.each([
    ["string", { shareCycleTiming: "true" }],
    ["number", { shareCycleTiming: 1 }],
    ["null", { shareDetailView: null }],
    ["array", { shareDetailFlow: [true] }],
  ])("rejects a non-boolean %s value", (_label, value) => {
    expect(updateSharingPreferencesSchema.safeParse(value).success).toBe(false);
  });

  it("rejects a non-object body", () => {
    expect(updateSharingPreferencesSchema.safeParse(true).success).toBe(false);
    expect(updateSharingPreferencesSchema.safeParse([]).success).toBe(false);
    expect(updateSharingPreferencesSchema.safeParse(null).success).toBe(false);
  });
});

describe("isPartnerDetailAvailable", () => {
  it("requires the master toggle", () => {
    expect(
      isPartnerDetailAvailable(prefs({ shareDetailDates: true })),
    ).toBe(false);
  });

  it("requires at least one detail field", () => {
    expect(isPartnerDetailAvailable(prefs({ shareDetailView: true }))).toBe(
      false,
    );
  });

  it("is available with the master and either field on", () => {
    expect(
      isPartnerDetailAvailable(
        prefs({ shareDetailView: true, shareDetailDates: true }),
      ),
    ).toBe(true);
    expect(
      isPartnerDetailAvailable(
        prefs({ shareDetailView: true, shareDetailFlow: true }),
      ),
    ).toBe(true);
  });
});

describe("hasAnySharingEnabled", () => {
  it("is false for the all-OFF default", () => {
    expect(hasAnySharingEnabled(prefs())).toBe(false);
  });

  it("counts each Tier 1 toggle on its own", () => {
    expect(hasAnySharingEnabled(prefs({ shareCycleTiming: true }))).toBe(true);
    expect(hasAnySharingEnabled(prefs({ shareHeavyFlowHeadsUp: true }))).toBe(
      true,
    );
  });

  it("does not count a detail toggle that cannot be reached", () => {
    expect(hasAnySharingEnabled(prefs({ shareDetailDates: true }))).toBe(false);
    expect(hasAnySharingEnabled(prefs({ shareDetailFlow: true }))).toBe(false);
    expect(hasAnySharingEnabled(prefs({ shareDetailView: true }))).toBe(false);
  });

  it("counts a reachable detailed view", () => {
    expect(
      hasAnySharingEnabled(
        prefs({ shareDetailView: true, shareDetailFlow: true }),
      ),
    ).toBe(true);
  });
});

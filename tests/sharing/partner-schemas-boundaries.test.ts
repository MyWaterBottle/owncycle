import { describe, expect, it } from "vitest";
import {
  DEFAULT_SHARING_PREFERENCES,
  hasAnySharingEnabled,
  isPartnerDetailAvailable,
  relationshipIdParamSchema,
  updateSharingPreferencesSchema,
  type SharingPreferencesDto,
} from "@/features/sharing/partner-schemas";

/**
 * A v4-shaped id whose canonical form is already lowercase. The DB stores ids
 * as TEXT (no case folding), so normalization is the only thing that makes an
 * uppercase path segment resolvable at all.
 */
const UUID = "3f8c1c1e-9a4b-4f5d-8e2a-1b6c7d8e9f01";

const TOGGLE_KEYS = [
  "shareCycleTiming",
  "shareHeavyFlowHeadsUp",
  "shareDetailView",
  "shareDetailDates",
  "shareDetailFlow",
] as const;

function preferencesFromMask(mask: number): SharingPreferencesDto {
  const prefs: SharingPreferencesDto = { ...DEFAULT_SHARING_PREFERENCES };
  TOGGLE_KEYS.forEach((key, index) => {
    prefs[key] = ((mask >> index) & 1) === 1;
  });
  return prefs;
}

function issueText(result: { error?: { issues: unknown[] } }): string {
  return JSON.stringify(result.error?.issues ?? []);
}

describe("updateSharingPreferencesSchema boundary: empty and non-object bodies", () => {
  it("rejects an empty object with the explicit no-op guard message", () => {
    const parsed = updateSharingPreferencesSchema.safeParse({});

    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(
        parsed.error.issues.some(
          (issue) =>
            issue.message === "At least one preference must be provided",
        ),
      ).toBe(true);
    }
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["boolean", true],
    ["number", 0],
    ["string", "shareCycleTiming=true"],
    ["array", []],
    ["array of valid patches", [{ shareCycleTiming: true }]],
  ])("rejects a %s body", (_label, body) => {
    expect(updateSharingPreferencesSchema.safeParse(body).success).toBe(false);
  });
});

describe("updateSharingPreferencesSchema boundary: unknown keys", () => {
  it.each([
    ["ownerId", "ownerId"],
    ["relationshipId", "relationshipId"],
    ["partnerId", "partnerId"],
    ["actorId", "actorId"],
    ["privateNote", "privateNote"],
    ["sequence", "sequence"],
    ["includeLongGap", "includeLongGap"],
  ])("rejects an unknown %s key", (_label, key) => {
    const parsed = updateSharingPreferencesSchema.safeParse({ [key]: UUID });

    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(issueText(parsed)).toContain(key);
    }
  });

  it("rejects a valid toggle mixed with an unknown key", () => {
    const parsed = updateSharingPreferencesSchema.safeParse({
      shareCycleTiming: true,
      shareEverything: true,
    });

    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(issueText(parsed)).toContain("shareEverything");
    }
  });

  it.each([
    ["empty string", { "": true }],
    ["whitespace-only", { " ": true }],
    ["zero-width space", { "\u200b": true }],
    ["prototype-like", { constructor: true }],
    ["toString", { toString: true }],
  ])("rejects an unexpected %s key", (_label, body) => {
    expect(updateSharingPreferencesSchema.safeParse(body).success).toBe(false);
  });

  it("rejects a huge unknown field rather than letting it through", () => {
    const parsed = updateSharingPreferencesSchema.safeParse({
      shareCycleTiming: true,
      note: "a".repeat(10_000),
    });

    expect(parsed.success).toBe(false);
  });
});

describe("updateSharingPreferencesSchema boundary: prototype pollution", () => {
  it("does not let a JSON __proto__ payload smuggle a preference through", () => {
    // JSON.parse (unlike an object literal) creates __proto__ as an own key.
    const body: unknown = JSON.parse(
      '{"__proto__":{"shareDetailView":true,"shareDetailDates":true}}',
    );

    const parsed = updateSharingPreferencesSchema.safeParse(body);

    expect(parsed.success).toBe(false);
    expect(({} as Record<string, unknown>).shareDetailView).toBeUndefined();
    expect(Object.prototype).not.toHaveProperty("shareDetailView");
  });

  it("keeps the returned object free of inherited keys", () => {
    const parsed = updateSharingPreferencesSchema.safeParse({
      shareCycleTiming: true,
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(Object.keys(parsed.data)).toEqual(["shareCycleTiming"]);
      expect(Object.getPrototypeOf(parsed.data)).toBe(Object.prototype);
    }
  });
});

describe("updateSharingPreferencesSchema boundary: value types", () => {
  it.each([
    ["string true", { shareCycleTiming: "true" }],
    ["string false", { shareCycleTiming: "false" }],
    ["uppercase string", { shareCycleTiming: "TRUE" }],
    ["whitespace string", { shareCycleTiming: " " }],
    ["empty string", { shareDetailView: "" }],
    ["number 1", { shareCycleTiming: 1 }],
    ["number 0", { shareDetailFlow: 0 }],
    ["null", { shareHeavyFlowHeadsUp: null }],
    ["null on a field toggle", { shareDetailDates: null }],
    ["array", { shareDetailFlow: [true] }],
    ["object", { shareDetailView: { value: true } }],
    ["nested patch", { shareDetailView: { shareDetailDates: true } }],
  ])("rejects a non-boolean %s", (_label, body) => {
    expect(updateSharingPreferencesSchema.safeParse(body).success).toBe(false);
  });

  it("accepts explicit false so an owner can turn a toggle back off", () => {
    const parsed = updateSharingPreferencesSchema.safeParse({
      shareCycleTiming: false,
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({ shareCycleTiming: false });
    }
  });

  it("accepts all five toggles at once and preserves each value", () => {
    const parsed = updateSharingPreferencesSchema.safeParse({
      shareCycleTiming: true,
      shareHeavyFlowHeadsUp: false,
      shareDetailView: true,
      shareDetailDates: false,
      shareDetailFlow: true,
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({
        shareCycleTiming: true,
        shareHeavyFlowHeadsUp: false,
        shareDetailView: true,
        shareDetailDates: false,
        shareDetailFlow: true,
      });
    }
  });

  it("injects no defaults: a one-key patch stays a one-key patch", () => {
    const parsed = updateSharingPreferencesSchema.safeParse({
      shareDetailFlow: true,
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(Object.keys(parsed.data)).toEqual(["shareDetailFlow"]);
    }
  });
});

describe("relationshipIdParamSchema boundary: normalization", () => {
  it("lowercases every hex group, not just the first", () => {
    const uppercase = "ABCDEFAB-CDEF-4ABC-8DEF-ABCDEFABCDEF";
    const parsed = relationshipIdParamSchema.safeParse(uppercase);

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toBe(uppercase.toLowerCase());
      expect(parsed.data).toHaveLength(36);
      expect(parsed.data).not.toMatch(/[A-F]/);
    }
  });

  it("is idempotent", () => {
    const once = relationshipIdParamSchema.parse(UUID.toUpperCase());
    const twice = relationshipIdParamSchema.parse(once);

    expect(twice).toBe(once);
    expect(once).toBe(UUID);
  });

  it("does not trim or rewrite surrounding characters", () => {
    expect(relationshipIdParamSchema.safeParse(` ${UUID}`).success).toBe(false);
    expect(relationshipIdParamSchema.safeParse(`${UUID} `).success).toBe(false);
    expect(relationshipIdParamSchema.safeParse(`${UUID}\n`).success).toBe(false);
    expect(relationshipIdParamSchema.safeParse(`\t${UUID}`).success).toBe(
      false,
    );
  });

  it("rejects an id with an invisible character spliced in", () => {
    const zeroWidth = `${UUID.slice(0, 8)}\u200b${UUID.slice(8)}`;
    const softHyphen = `${UUID.slice(0, 18)}\u00ad${UUID.slice(18)}`;

    expect(relationshipIdParamSchema.safeParse(zeroWidth).success).toBe(false);
    expect(relationshipIdParamSchema.safeParse(softHyphen).success).toBe(false);
  });

  it.each([
    ["one character short", UUID.slice(0, -1)],
    ["one character long", `${UUID}a`],
    ["braced", `{${UUID}}`],
    ["urn prefixed", `urn:uuid:${UUID}`],
    ["path prefixed", `/api/partner/${UUID}`],
    ["no hyphens", UUID.replaceAll("-", "")],
    ["sql-ish", "' OR 1=1 --"],
    ["json-ish", JSON.stringify(UUID)],
    ["empty", ""],
    ["whitespace", "   "],
  ])("rejects a %s id", (_label, value) => {
    expect(relationshipIdParamSchema.safeParse(value).success).toBe(false);
  });

  it.each([
    ["number", 42],
    ["boolean", true],
    ["null", null],
    ["undefined", undefined],
    ["object", { relationshipId: UUID }],
    ["array", [UUID]],
  ])("rejects a non-string %s", (_label, value) => {
    expect(relationshipIdParamSchema.safeParse(value).success).toBe(false);
  });
});

describe("sharing toggle truth table (all 32 combinations)", () => {
  it("derives detail availability and 'anything shared' from the same rules", () => {
    for (let mask = 0; mask < 32; mask += 1) {
      const prefs = preferencesFromMask(mask);
      const label = `mask ${mask.toString(2).padStart(5, "0")}`;
      const expectedDetail =
        prefs.shareDetailView &&
        (prefs.shareDetailDates || prefs.shareDetailFlow);
      const expectedAny =
        prefs.shareCycleTiming ||
        prefs.shareHeavyFlowHeadsUp ||
        expectedDetail;

      expect(isPartnerDetailAvailable(prefs), label).toBe(expectedDetail);
      expect(hasAnySharingEnabled(prefs), label).toBe(expectedAny);
    }
  });

  it("reports nothing shared for the default OFF row", () => {
    expect(hasAnySharingEnabled({ ...DEFAULT_SHARING_PREFERENCES })).toBe(false);
    expect(isPartnerDetailAvailable({ ...DEFAULT_SHARING_PREFERENCES })).toBe(
      false,
    );
  });

  it("never counts an unreachable detail field as shared data", () => {
    // Field(s) on, master off: the partner cannot reach the detail route at all.
    expect(
      hasAnySharingEnabled(
        preferencesFromMask(0b11000), // dates + flow, master off
      ),
    ).toBe(false);
    expect(
      hasAnySharingEnabled(
        preferencesFromMask(0b00100), // master only
      ),
    ).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { updateAccountPreferencesSchema } from "@/features/users/preferences-schemas";

describe("updateAccountPreferencesSchema", () => {
  it("accepts tracking on", () => {
    const parsed = updateAccountPreferencesSchema.safeParse({
      trackingEnabled: true,
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({ trackingEnabled: true });
    }
  });

  it("accepts tracking off", () => {
    const parsed = updateAccountPreferencesSchema.safeParse({
      trackingEnabled: false,
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({ trackingEnabled: false });
    }
  });

  it("rejects a non-boolean value", () => {
    expect(
      updateAccountPreferencesSchema.safeParse({ trackingEnabled: "false" })
        .success,
    ).toBe(false);
    expect(
      updateAccountPreferencesSchema.safeParse({ trackingEnabled: 1 }).success,
    ).toBe(false);
  });

  it("rejects an empty body", () => {
    expect(updateAccountPreferencesSchema.safeParse({}).success).toBe(false);
  });

  it("rejects extra keys so no other User column can be written", () => {
    const parsed = updateAccountPreferencesSchema.safeParse({
      trackingEnabled: true,
      email: "attacker@example.com",
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects a missing required field", () => {
    expect(
      updateAccountPreferencesSchema.safeParse({ trackingEnabled: null })
        .success,
    ).toBe(false);
  });
});

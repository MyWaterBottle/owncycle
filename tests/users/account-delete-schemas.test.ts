import { describe, expect, it } from "vitest";
import {
  DELETE_ACCOUNT_PHRASE,
  deleteAccountSchema,
} from "@/features/users/account-delete-schemas";

describe("deleteAccountSchema", () => {
  it("exports the exact confirmation phrase", () => {
    expect(DELETE_ACCOUNT_PHRASE).toBe("DELETE");
  });

  it("accepts the exact DELETE phrase with a password", () => {
    const parsed = deleteAccountSchema.safeParse({
      confirmation: "DELETE",
      password: "correct-horse",
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.confirmation).toBe("DELETE");
      expect(parsed.data.password).toBe("correct-horse");
    }
  });

  it("rejects lowercase, padded and missing confirmation phrases", () => {
    for (const confirmation of ["delete", "Delete", "DELETE ", " DELETE", ""]) {
      const parsed = deleteAccountSchema.safeParse({
        confirmation,
        password: "correct-horse",
      });
      expect(parsed.success).toBe(false);
    }

    expect(deleteAccountSchema.safeParse({ password: "x" }).success).toBe(false);
  });

  it("never trims a password's leading or trailing spaces", () => {
    const parsed = deleteAccountSchema.safeParse({
      confirmation: "DELETE",
      password: "  pass word  ",
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.password).toBe("  pass word  ");
    }
  });

  it("rejects a password made only of spaces", () => {
    expect(
      deleteAccountSchema.safeParse({
        confirmation: "DELETE",
        password: "   ",
      }).success,
    ).toBe(false);
  });

  it("rejects unknown keys", () => {
    expect(
      deleteAccountSchema.safeParse({
        confirmation: "DELETE",
        password: "correct-horse",
        userId: "smuggled-id",
      }).success,
    ).toBe(false);
  });

  it("trims and accepts a valid email", () => {
    const parsed = deleteAccountSchema.safeParse({
      confirmation: "DELETE",
      email: "  person@example.com  ",
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.email).toBe("person@example.com");
    }
  });

  it("rejects an invalid email", () => {
    expect(
      deleteAccountSchema.safeParse({
        confirmation: "DELETE",
        email: "not-an-email",
      }).success,
    ).toBe(false);
  });
});

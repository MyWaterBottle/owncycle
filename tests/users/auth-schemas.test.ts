import { describe, expect, it } from "vitest";
import {
  mapAuthErrorCode,
  signInSchema,
  signUpSchema,
} from "@/features/users/auth-schemas";

const validSignUp = {
  name: "Alex",
  email: "alex@example.com",
  password: "correct-horse-battery",
};

const emailDomain = "@example.com";
const email254 = `${"a".repeat(254 - emailDomain.length)}${emailDomain}`;
const email255 = `${"a".repeat(255 - emailDomain.length)}${emailDomain}`;

describe("signUpSchema", () => {
  it("accepts valid sign-up input and normalizes email + name", () => {
    const result = signUpSchema.safeParse({
      name: "  Alex  ",
      email: "  Alex@Example.COM ",
      password: "correct-horse-battery",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({
        name: "Alex",
        email: "alex@example.com",
        password: "correct-horse-battery",
      });
    }
  });

  it("rejects blank and whitespace-only names", () => {
    expect(
      signUpSchema.safeParse({ ...validSignUp, name: "" }).success,
    ).toBe(false);
    expect(
      signUpSchema.safeParse({ ...validSignUp, name: "   " }).success,
    ).toBe(false);
  });

  it("rejects names made only of invisible or zero-width characters", () => {
    const invisibleOnly = "\u200B\u200C\u200D\uFEFF\u2060\u00AD";
    const result = signUpSchema.safeParse({
      ...validSignUp,
      name: invisibleOnly,
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe("Enter your name");
    }
  });

  it("strips invisible characters from otherwise valid names", () => {
    const result = signUpSchema.safeParse({
      ...validSignUp,
      name: "  \u200BAlex\u00AD\u2060  ",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe("Alex");
    }
  });

  it("rejects names longer than 80 characters", () => {
    expect(
      signUpSchema.safeParse({
        ...validSignUp,
        name: "a".repeat(81),
      }).success,
    ).toBe(false);
    expect(
      signUpSchema.safeParse({
        ...validSignUp,
        name: "a".repeat(80),
      }).success,
    ).toBe(true);
  });

  it("rejects invalid emails", () => {
    expect(
      signUpSchema.safeParse({ ...validSignUp, email: "not-an-email" }).success,
    ).toBe(false);
  });

  it("accepts a 254-character email and rejects 255", () => {
    expect(email254).toHaveLength(254);
    expect(email255).toHaveLength(255);

    const accepted = signUpSchema.safeParse({
      ...validSignUp,
      email: email254,
    });
    expect(accepted.success).toBe(true);
    if (accepted.success) {
      expect(accepted.data.email).toBe(email254);
    }

    const rejected = signUpSchema.safeParse({ ...validSignUp, email: email255 });
    expect(rejected.success).toBe(false);
    if (!rejected.success) {
      expect(rejected.error.issues[0]?.message).toBe(
        "Email must be 254 characters or fewer",
      );
    }
  });

  it("rejects short passwords", () => {
    expect(
      signUpSchema.safeParse({ ...validSignUp, password: "short" }).success,
    ).toBe(false);
  });

  it("rejects passwords made only of whitespace", () => {
    const result = signUpSchema.safeParse({
      ...validSignUp,
      password: "        ",
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe(
        "Password cannot be only spaces",
      );
    }
  });

  it("preserves leading and trailing spaces in passwords (never trims)", () => {
    const password = "  correct-horse  ";
    const result = signUpSchema.safeParse({ ...validSignUp, password });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.password).toBe(password);
    }
  });

  it("rejects passwords longer than 128 characters", () => {
    expect(
      signUpSchema.safeParse({
        ...validSignUp,
        password: "a".repeat(129),
      }).success,
    ).toBe(false);
    expect(
      signUpSchema.safeParse({
        ...validSignUp,
        password: "a".repeat(128),
      }).success,
    ).toBe(true);
  });
});

describe("signInSchema", () => {
  it("rejects an empty password", () => {
    expect(
      signInSchema.safeParse({ email: "user@example.com", password: "" })
        .success,
    ).toBe(false);
  });

  it("rejects a password made only of whitespace", () => {
    const result = signInSchema.safeParse({
      email: "user@example.com",
      password: "   ",
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe("Enter your password");
    }
  });

  it("preserves leading and trailing spaces in passwords and normalizes email", () => {
    const password = "  any-non-empty-password  ";
    const result = signInSchema.safeParse({
      email: " USER@Example.com ",
      password,
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.email).toBe("user@example.com");
      expect(result.data.password).toBe(password);
    }
  });

  it("rejects passwords longer than 128 characters", () => {
    expect(
      signInSchema.safeParse({
        email: "user@example.com",
        password: "a".repeat(129),
      }).success,
    ).toBe(false);
  });
});

const LINK_ACCOUNT_ERROR =
  "Could not link your Google account. Please try again or sign in with your email.";
const STATE_ERROR =
  "Your sign-in session expired or did not match. Please try signing in again.";
const GENERIC_ERROR = "Sign-in could not be completed. Please try again.";

describe("mapAuthErrorCode", () => {
  const cases: Array<[string | undefined, string | null]> = [
    [undefined, null],
    ["", null],
    ["state_mismatch", STATE_ERROR],
    ["state_security_mismatch", STATE_ERROR],
    ["state_not_found", STATE_ERROR],
    ["access_denied", "Sign-in was cancelled. You can try again anytime."],
    [
      "email_not_verified",
      "Please verify your email address before logging in.",
    ],
    ["unable_to_link_account", LINK_ACCOUNT_ERROR],
    ["account_already_linked_to_different_user", LINK_ACCOUNT_ERROR],
    ["email_does_not_match", LINK_ACCOUNT_ERROR],
    ["account_not_linked", LINK_ACCOUNT_ERROR],
    ["some_internal_provider_error", GENERIC_ERROR],
  ];

  it.each(cases)("maps %s to the expected message", (code, expected) => {
    expect(mapAuthErrorCode(code)).toBe(expected);
  });

  it("never enumerates account existence when linking fails", () => {
    for (const code of [
      "unable_to_link_account",
      "account_already_linked_to_different_user",
      "email_does_not_match",
      "account_not_linked",
    ]) {
      expect(mapAuthErrorCode(code)).toBe(LINK_ACCOUNT_ERROR);
    }
  });
});

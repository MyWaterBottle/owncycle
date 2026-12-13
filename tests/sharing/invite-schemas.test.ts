import { describe, expect, it } from "vitest";
import {
  acceptInviteSchema,
  createInviteSchema,
  INVITE_LABEL_MAX_LENGTH,
  INVITE_TTL_HOURS,
  inviteIdParamSchema,
  MAX_ACTIVE_PARTNERS_PER_OWNER,
  MAX_PENDING_INVITES_PER_OWNER,
} from "@/features/sharing/invite-schemas";
import { sanitizeNextPath } from "@/features/users/auth-schemas";
import { maskEmail } from "@/features/sharing/invites";

const VALID_TOKEN = "a".repeat(43);
const UUID = "11111111-1111-4111-8111-111111111111";

describe("invite limits", () => {
  it("locks the contract values", () => {
    expect(INVITE_TTL_HOURS).toBe(48);
    expect(MAX_PENDING_INVITES_PER_OWNER).toBe(5);
    expect(MAX_ACTIVE_PARTNERS_PER_OWNER).toBe(5);
    expect(INVITE_LABEL_MAX_LENGTH).toBe(40);
  });
});

describe("createInviteSchema", () => {
  it("accepts an empty body as a label-less invite", () => {
    expect(createInviteSchema.safeParse({}).success).toBe(true);
    expect(createInviteSchema.safeParse({ label: undefined }).success).toBe(
      true,
    );
    expect(createInviteSchema.safeParse({ label: null }).success).toBe(true);
  });

  it("trims a label", () => {
    const result = createInviteSchema.safeParse({ label: "  Alex  " });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.label).toBe("Alex");
    }
  });

  it("normalizes a whitespace-only label to null", () => {
    const result = createInviteSchema.safeParse({ label: "    " });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.label).toBeNull();
    }
  });

  it("rejects a label over the cap", () => {
    expect(
      createInviteSchema.safeParse({
        label: "a".repeat(INVITE_LABEL_MAX_LENGTH),
      }).success,
    ).toBe(true);
    expect(
      createInviteSchema.safeParse({
        label: "a".repeat(INVITE_LABEL_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
  });

  it("rejects unknown keys and non-string labels", () => {
    expect(
      createInviteSchema.safeParse({ label: "Alex", ownerId: UUID }).success,
    ).toBe(false);
    expect(createInviteSchema.safeParse({ label: 42 }).success).toBe(false);
  });
});

describe("acceptInviteSchema", () => {
  it("accepts a base64url token of the expected length", () => {
    const result = acceptInviteSchema.safeParse({ token: VALID_TOKEN });
    expect(result.success).toBe(true);
  });

  it.each([
    ["too short", "a".repeat(31)],
    ["too long", "a".repeat(129)],
    ["empty", ""],
    ["base64 padding", `${"a".repeat(42)}=`],
    ["url-unsafe characters", `${"a".repeat(42)}+`],
    ["path traversal", "../../etc/passwd"],
  ])("rejects a %s token", (_label, token) => {
    expect(acceptInviteSchema.safeParse({ token }).success).toBe(false);
  });

  it("rejects unknown keys and a missing token", () => {
    expect(
      acceptInviteSchema.safeParse({ token: VALID_TOKEN, ownerId: UUID })
        .success,
    ).toBe(false);
    expect(acceptInviteSchema.safeParse({}).success).toBe(false);
  });
});

describe("inviteIdParamSchema", () => {
  it("accepts a uuid and rejects a non-uuid", () => {
    expect(inviteIdParamSchema.safeParse(UUID).success).toBe(true);
    expect(inviteIdParamSchema.safeParse("not-a-uuid").success).toBe(false);
  });
});

describe("maskEmail", () => {
  it("keeps the first character of the local part and the domain", () => {
    expect(maskEmail("alex@example.com")).toBe("a•••@example.com");
    expect(maskEmail("user.test@example.com")).toBe("u•••@example.com");
    expect(maskEmail("user.test@example.com")).not.toContain("user");
  });

  it("hides a one-character local part completely", () => {
    expect(maskEmail("a@example.com")).toBe("•••@example.com");
  });

  it("trims surrounding whitespace first", () => {
    expect(maskEmail("  alex@example.com  ")).toBe("a•••@example.com");
  });

  it("splits on the last @ so a stray earlier one cannot leak", () => {
    expect(maskEmail("alex@sub@example.com")).toBe("a•••@example.com");
  });

  it.each([
    ["no @", "not-an-email"],
    ["an empty domain", "alex@"],
    ["an empty string", ""],
    ["only whitespace", "   "],
    ["only @", "@"],
  ])("returns the placeholder for %s", (_name, input) => {
    expect(maskEmail(input)).toBe("•••");
  });

  it("never returns a local part longer than one character", () => {
    const masked = maskEmail("verylonglocalpart@example.com");
    expect(masked.startsWith("v•••@")).toBe(true);
    expect(masked).not.toContain("verylonglocalpart");
  });
});

describe("sanitizeNextPath", () => {
  const allowed = [
    "/dashboard",
    "/history",
    "/sharing",
    "/account",
    `/invite/${VALID_TOKEN}`,
  ];

  it.each(allowed)("allows the app path %s", (path) => {
    expect(sanitizeNextPath(path)).toBe(path);
  });

  it("trims surrounding whitespace before checking", () => {
    expect(sanitizeNextPath("  /sharing  ")).toBe("/sharing");
  });

  it("takes the first value when Next hands over an array", () => {
    expect(sanitizeNextPath(["/history", "//evil.com"])).toBe("/history");
    expect(sanitizeNextPath(["//evil.com"])).toBe("/dashboard");
  });

  it.each([
    ["protocol-relative", "//evil.com"],
    ["absolute URL", "https://evil.com"],
    ["backslash escape", "/\\evil.com"],
    ["javascript scheme", "javascript:alert(1)"],
    ["query smuggling", "/dashboard?next=https://evil.com"],
    ["hash smuggling", "/dashboard#x"],
    ["unlisted app path", "/account/delete"],
    ["nested invite path", `/invite/${VALID_TOKEN}/extra`],
    ["short invite token", "/invite/abc"],
    ["relative path", "dashboard"],
    ["empty", ""],
  ])("falls back to /dashboard for %s", (_label, candidate) => {
    expect(sanitizeNextPath(candidate)).toBe("/dashboard");
  });

  it("falls back for null, undefined and non-strings", () => {
    expect(sanitizeNextPath(null)).toBe("/dashboard");
    expect(sanitizeNextPath(undefined)).toBe("/dashboard");
    expect(sanitizeNextPath([] as unknown as string[])).toBe("/dashboard");
  });
});

import { describe, expect, it } from "vitest";
import {
  acceptInviteSchema,
  createInviteSchema,
  INVITE_LABEL_MAX_LENGTH,
  INVITE_TOKEN_PATTERN,
  inviteIdParamSchema,
} from "@/features/sharing/invite-schemas";
import { sanitizeNextPath } from "@/features/users/auth-schemas";

const TOKEN_32 = "a".repeat(32);
const TOKEN_43 = "a".repeat(43);
const TOKEN_128 = "a".repeat(128);
const UUID = "11111111-1111-4111-8111-111111111111";

describe("createInviteSchema: label length is capped BEFORE trimming", () => {
  it("accepts exactly INVITE_LABEL_MAX_LENGTH characters", () => {
    const label = "a".repeat(INVITE_LABEL_MAX_LENGTH);
    const result = createInviteSchema.safeParse({ label });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.label).toBe(label);
  });

  it("rejects INVITE_LABEL_MAX_LENGTH + 1 characters", () => {
    expect(
      createInviteSchema.safeParse({
        label: "a".repeat(INVITE_LABEL_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
  });

  it("rejects a label that only exceeds the cap because of its padding", () => {
    // 41 raw characters whose trimmed value is a legal 40. `.max()` runs on the
    // raw string, so padding pushes a valid label over the limit.
    const padded = ` ${"a".repeat(INVITE_LABEL_MAX_LENGTH)}`;
    expect(padded.length).toBe(INVITE_LABEL_MAX_LENGTH + 1);
    expect(padded.trim().length).toBe(INVITE_LABEL_MAX_LENGTH);
    expect(createInviteSchema.safeParse({ label: padded }).success).toBe(false);

    const trailing = `${"a".repeat(INVITE_LABEL_MAX_LENGTH)} `;
    expect(createInviteSchema.safeParse({ label: trailing }).success).toBe(
      false,
    );
  });

  it("accepts a padded label whose raw length fits the cap", () => {
    const label = `  ${"a".repeat(INVITE_LABEL_MAX_LENGTH - 2)}`;
    expect(label.length).toBe(INVITE_LABEL_MAX_LENGTH);
    const result = createInviteSchema.safeParse({ label });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.label).toBe("a".repeat(INVITE_LABEL_MAX_LENGTH - 2));
    }
  });

  it("counts code points, not UTF-16 units (Zod v4 semantics)", () => {
    // 40 emoji = 80 UTF-16 units but 40 code points, so it fits the cap.
    const fortyEmoji = "\u{1F600}".repeat(INVITE_LABEL_MAX_LENGTH);
    expect(fortyEmoji.length).toBe(INVITE_LABEL_MAX_LENGTH * 2);
    expect(createInviteSchema.safeParse({ label: fortyEmoji }).success).toBe(
      true,
    );
    expect(
      createInviteSchema.safeParse({
        label: "\u{1F600}".repeat(INVITE_LABEL_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
  });
});

describe("createInviteSchema: whitespace handling", () => {
  it.each([
    ["three spaces", "   "],
    ["tab and newline", "\t\n"],
    ["non-breaking space", "\u00A0\u00A0"],
    ["ideographic space", "\u3000"],
    ["empty string", ""],
  ])("normalizes a %s label to null", (_name, label) => {
    const result = createInviteSchema.safeParse({ label });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.label).toBeNull();
  });

  it("keeps inner whitespace of a real label", () => {
    const result = createInviteSchema.safeParse({ label: "  Alex  Smith " });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.label).toBe("Alex  Smith");
  });

  it.each([
    ["zero-width spaces", "\u200B\u200B"],
    ["a write/override pair", "\u202D\u202E"],
    ["word joiners", "\u2060\u2061"],
    ["a soft hyphen", "\u00AD"],
    ["a byte-order mark", "\uFEFF"],
    ["invisible characters padded with spaces", " \u200B \uFEFF "],
  ])("normalizes an invisible-only label (%s) to null", (_name, label) => {
    const result = createInviteSchema.safeParse({ label });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.label).toBeNull();
  });

  it("strips invisible characters from a real label", () => {
    const result = createInviteSchema.safeParse({
      label: " \u200BAlex\u2060 ",
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.label).toBe("Alex");
  });

  it("rejects an invisible payload larger than the cap before stripping it", () => {
    // The cap runs on the raw string, so 41 invisible characters are refused
    // instead of being stripped into a free pass.
    expect(
      createInviteSchema.safeParse({
        label: "\u200B".repeat(INVITE_LABEL_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
    expect(
      createInviteSchema.safeParse({
        label: "\u200B".repeat(INVITE_LABEL_MAX_LENGTH),
      }).success,
    ).toBe(true);
  });
});

describe("createInviteSchema: shape", () => {
  it("rejects unknown keys (strict)", () => {
    expect(
      createInviteSchema.safeParse({ label: "Alex", ownerId: UUID }).success,
    ).toBe(false);
    expect(
      createInviteSchema.safeParse({ label: "Alex", expiresAt: "2027-01-01" })
        .success,
    ).toBe(false);
    expect(
      createInviteSchema.safeParse({ label: "Alex", acceptedAt: null }).success,
    ).toBe(false);
  });

  it.each([
    ["a number", 42],
    ["a boolean", true],
    ["an object", { nested: "x" }],
    ["an array", ["Alex"]],
    ["a Date", new Date("2026-12-12T00:00:00.000Z")],
  ])("rejects %s as the label", (_name, label) => {
    expect(createInviteSchema.safeParse({ label }).success).toBe(false);
  });

  it.each([
    ["an array body", [{ label: "Alex" }]],
    ["a string body", "label=Alex"],
    ["a number body", 7],
    ["null", null],
    ["a primitive true", true],
  ])("rejects %s", (_name, body) => {
    expect(createInviteSchema.safeParse(body).success).toBe(false);
  });
});

describe("acceptInviteSchema: token format boundaries", () => {
  it("accepts the 32 and 128 character boundaries", () => {
    expect(acceptInviteSchema.safeParse({ token: TOKEN_32 }).success).toBe(true);
    expect(acceptInviteSchema.safeParse({ token: TOKEN_128 }).success).toBe(
      true,
    );
  });

  it("rejects one character outside the boundaries", () => {
    expect(acceptInviteSchema.safeParse({ token: "a".repeat(31) }).success).toBe(
      false,
    );
    expect(acceptInviteSchema.safeParse({ token: "a".repeat(129) }).success).toBe(
      false,
    );
  });

  it.each([
    ["base64 padding", `${"a".repeat(42)}=`],
    ["base64 plus", `${"a".repeat(42)}+`],
    ["base64 slash", `${"a".repeat(42)}/`],
    ["percent escape", `/invite%2F${"a".repeat(36)}`],
    ["dot traversal", `..${"a".repeat(41)}`],
    ["leading space", ` ${"a".repeat(43)}`],
    ["trailing space", `${"a".repeat(43)} `],
    ["trailing newline", `${"a".repeat(43)}\n`],
    ["null byte", `${"a".repeat(42)}\u0000`],
    ["unicode letter", `\u0430${"a".repeat(42)}`],
    ["empty", ""],
  ])("rejects a token with %s", (_name, token) => {
    expect(acceptInviteSchema.safeParse({ token }).success).toBe(false);
  });

  it("does not trim the token before matching", () => {
    // " aa..." must not be silently repaired into a valid token.
    const result = acceptInviteSchema.safeParse({
      token: `  ${TOKEN_43}  `,
    });
    expect(result.success).toBe(false);
  });

  it.each([
    ["a number", 43],
    ["null", null],
    ["an array", [TOKEN_43]],
    ["an object", { token: TOKEN_43 }],
  ])("rejects %s as the token", (_name, token) => {
    expect(acceptInviteSchema.safeParse({ token }).success).toBe(false);
  });

  it("rejects unknown keys (strict)", () => {
    expect(
      acceptInviteSchema.safeParse({ token: TOKEN_43, ownerId: UUID }).success,
    ).toBe(false);
    expect(acceptInviteSchema.safeParse({ token: TOKEN_43, id: UUID }).success).toBe(
      false,
    );
  });
});

describe("INVITE_TOKEN_PATTERN", () => {
  it("is stateless: repeated .test() calls give the same answer", () => {
    // A /g or /y flag would leak lastIndex between the page render and the
    // route handler and alternate true/false.
    expect(INVITE_TOKEN_PATTERN.global).toBe(false);
    expect(INVITE_TOKEN_PATTERN.sticky).toBe(false);
    expect(INVITE_TOKEN_PATTERN.test(TOKEN_43)).toBe(true);
    expect(INVITE_TOKEN_PATTERN.test(TOKEN_43)).toBe(true);
    expect(INVITE_TOKEN_PATTERN.test("short")).toBe(false);
    expect(INVITE_TOKEN_PATTERN.test(TOKEN_43)).toBe(true);
  });
});

describe("inviteIdParamSchema", () => {
  it("accepts a canonical uuid", () => {
    expect(inviteIdParamSchema.safeParse(UUID).success).toBe(true);
  });

  it("normalizes uppercase hex and accepts non-v4 uuids (format only)", () => {
    // Ids are stored as TEXT, so Postgres will NOT case-fold them; the schema
    // lowercases instead, which is what lets the cancel route hit the real row.
    const upper = inviteIdParamSchema.safeParse(
      "11111111-1111-4111-8111-11111111111A",
    );
    expect(upper.success).toBe(true);
    if (upper.success) {
      expect(upper.data).toBe("11111111-1111-4111-8111-11111111111a");
    }

    const allUpper = inviteIdParamSchema.safeParse(UUID.toUpperCase());
    expect(allUpper.success).toBe(true);
    if (allUpper.success) expect(allUpper.data).toBe(UUID.toLowerCase());

    const nil = inviteIdParamSchema.safeParse("00000000-0000-0000-0000-000000000000");
    expect(nil.success).toBe(true);
    if (nil.success) {
      expect(nil.data).toBe("00000000-0000-0000-0000-000000000000");
    }
  });

  it.each([
    ["32 hex without dashes", "11111111111141118111111111111111"],
    ["braced uuid", `{${UUID}}`],
    ["trailing space", `${UUID} `],
    ["leading space", ` ${UUID}`],
    ["empty", ""],
    ["not-a-uuid", "not-a-uuid"],
    ["sql injection", "' OR 1=1 --"],
    ["path traversal", "../../etc/passwd"],
  ])("rejects %s", (_name, id) => {
    expect(inviteIdParamSchema.safeParse(id).success).toBe(false);
  });

  it("rejects non-strings", () => {
    expect(inviteIdParamSchema.safeParse(null).success).toBe(false);
    expect(inviteIdParamSchema.safeParse(undefined).success).toBe(false);
    expect(inviteIdParamSchema.safeParse([UUID]).success).toBe(false);
    expect(inviteIdParamSchema.safeParse(42).success).toBe(false);
  });
});

describe("sanitizeNextPath: adversarial input", () => {
  it.each([
    ["protocol-relative //evil.com", "//evil.com"],
    ["protocol-relative lookalike //dashboard", "//dashboard"],
    ["backslash escape /\\evil.com", "/\\evil.com"],
    ["backslash before dashboard", "/\\dashboard"],
    ["encoded traversal", "/invite/..%2f..%2fadmin"],
    ["query string on a valid path", `/invite/${TOKEN_43}?foo=bar`],
    ["hash on a valid path", `/invite/${TOKEN_43}#hash`],
    ["query on dashboard", "/dashboard?next=https://evil.com"],
    ["hash on dashboard", "/dashboard#x"],
    ["31 character token", `/invite/${"a".repeat(31)}`],
    ["129 character token", `/invite/${"a".repeat(129)}`],
    ["null byte suffixed token", `/invite/${TOKEN_43}\u0000`],
    ["null byte prefixed path", "\u0000/dashboard"],
    ["newline then a foreign origin", "/dashboard\n//evil.com"],
    ["uppercase path", "/DASHBOARD"],
    ["unicode lookalike path", "/dashbo\u00E4rd"],
    ["trailing slash", "/dashboard/"],
    ["double trailing slash", "/dashboard//"],
    ["sub-path", "/dashboard/settings"],
    ["relative path", "dashboard"],
    ["absolute https URL", "https://evil.com"],
    ["absolute http URL", "http://evil.com/invite/" + TOKEN_43],
    ["javascript scheme", "javascript:alert(1)"],
    ["data scheme", "data:text/html,<script>alert(1)</script>"],
    ["empty string", ""],
    ["only whitespace", "   "],
    ["only a slash", "/"],
    ["encoded slash in an app path", "/sharing%2F.."],
  ])("falls back to /dashboard for %s", (_name, candidate) => {
    expect(sanitizeNextPath(candidate)).toBe("/dashboard");
  });

  it.each(["/dashboard", "/history", "/sharing", "/account"])(
    "keeps the allowlisted path %s",
    (path) => {
      expect(sanitizeNextPath(path)).toBe(path);
    },
  );

  it("keeps an invite path at both token length boundaries", () => {
    expect(sanitizeNextPath(`/invite/${TOKEN_32}`)).toBe(`/invite/${TOKEN_32}`);
    expect(sanitizeNextPath(`/invite/${TOKEN_128}`)).toBe(
      `/invite/${TOKEN_128}`,
    );
    expect(sanitizeNextPath(`/invite/${TOKEN_43}`)).toBe(`/invite/${TOKEN_43}`);
  });

  it("trims surrounding whitespace before matching", () => {
    expect(sanitizeNextPath("  /sharing  ")).toBe("/sharing");
    expect(sanitizeNextPath("\t/invite/" + TOKEN_43 + "\n")).toBe(
      `/invite/${TOKEN_43}`,
    );
  });

  it("uses the first array element and never a later one", () => {
    expect(sanitizeNextPath(["/history", "//evil.com"])).toBe("/history");
    expect(sanitizeNextPath(["/dashboard", "https://evil.com"])).toBe(
      "/dashboard",
    );
    expect(sanitizeNextPath(["//evil.com", "/history"])).toBe("/dashboard");
    expect(sanitizeNextPath([])).toBe("/dashboard");
  });

  it("falls back when the first array element is not a string", () => {
    expect(sanitizeNextPath([42] as unknown as string[])).toBe("/dashboard");
    expect(sanitizeNextPath([null] as unknown as string[])).toBe("/dashboard");
    expect(
      sanitizeNextPath([["/history"]] as unknown as string[]),
    ).toBe("/dashboard");
  });

  it("falls back for null/undefined", () => {
    expect(sanitizeNextPath(null)).toBe("/dashboard");
    expect(sanitizeNextPath(undefined)).toBe("/dashboard");
  });

  it("survives an oversized candidate without accepting it", () => {
    const huge = `/${"a".repeat(100_000)}`;
    expect(sanitizeNextPath(huge)).toBe("/dashboard");
  });
});

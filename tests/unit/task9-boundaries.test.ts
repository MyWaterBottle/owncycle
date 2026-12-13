import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  REDACTED,
  REDACTED_EMAIL,
  redactError,
  redactEvent,
  redactString,
  redactValue,
} from "@/lib/redact";
import { formatLogEntry, logger } from "@/lib/logger";
import {
  createBetterAuthRateLimitStorage,
  hashRateLimitKey,
  normalizeClientIp,
  PostgresRateLimitStore,
  resolveClientIp,
  type RateLimitRule,
} from "@/lib/rate-limit";
import { deleteAccountSchema } from "@/features/users/account-delete-schemas";
import { runSecurityChecks } from "../../scripts/security-check.mjs";
import {
  DEFAULT_BASE_URL,
  DEFAULT_MODEL,
  filterReviewDiff,
  runAiSecurityReview,
} from "../../scripts/ai-security-review.mjs";

const TRUNCATED = "...[TRUNCATED]";
const CIRCULAR = "[CIRCULAR]";

const SYNTHETIC_EMAIL = "synthetic@example.test";
const BASIC_CREDENTIAL = Buffer.from(
  "synthetic-user:synthetic-password",
).toString("base64");

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/* -------------------------------------------------------------------------- */
/* redact.ts: container shapes                                                */
/* -------------------------------------------------------------------------- */

describe("redactValue container shapes", () => {
  it("walks a null-prototype record instead of skipping its secrets", () => {
    const bare: Record<string, unknown> = Object.create(null);
    bare.password = "synthetic-password";
    bare.email = SYNTHETIC_EMAIL;
    bare.count = 2;

    expect(redactValue(bare)).toEqual({
      password: REDACTED,
      email: REDACTED,
      count: 2,
    });
  });

  it("marks a self-referencing null-prototype record as circular", () => {
    const bare: Record<string, unknown> = Object.create(null);
    bare.self = bare;

    expect(redactValue(bare)).toEqual({ self: CIRCULAR });
  });

  it("treats a null-prototype event as a record and an array as non-record", () => {
    const bare: Record<string, unknown> = Object.create(null);
    bare.token = "synthetic-token";

    expect(redactEvent(bare)).toEqual({ token: REDACTED });
    expect(redactEvent(["synthetic"] as unknown as Record<string, unknown>)).toEqual(
      {},
    );
  });

  it("collapses Buffer, typed-array, DataView and ArrayBuffer values to one marker", () => {
    const buffer = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
    const bytes = new Uint8Array([9, 10, 11, 12]);
    const view = new DataView(new ArrayBuffer(16));
    const floats = new Float64Array([1.5, 2.5]);

    const redacted = redactValue({
      buffer,
      bytes,
      view,
      floats,
      arrayBuffer: floats.buffer,
      nested: [buffer, { bytes }],
    });

    expect(redacted).toEqual({
      buffer: REDACTED,
      bytes: REDACTED,
      view: REDACTED,
      floats: REDACTED,
      arrayBuffer: REDACTED,
      nested: [REDACTED, { bytes: REDACTED }],
    });
    expect(JSON.stringify(redacted)).not.toMatch(/1,2,3/);
    expect(JSON.stringify(redacted)).not.toContain("9,10,11,12");
  });

  it("redacts sensitive keys nested inside arrays, Maps and Sets", () => {
    const payload = [
      { password: "synthetic-password" },
      new Map<unknown, unknown>([
        ["secret", "synthetic-secret"],
        ["outer", new Map<unknown, unknown>([["token", "synthetic-token"]])],
        ["bytes", Buffer.from([1, 2, 3, 4])],
        ["safe", "kept"],
      ]),
      new Set<unknown>([{ email: SYNTHETIC_EMAIL }, Buffer.from([5, 6, 7, 8])]),
    ];

    const redacted = redactValue(payload) as unknown[];

    expect(redacted[0]).toEqual({ password: REDACTED });
    expect(redacted[1]).toEqual({
      secret: REDACTED,
      outer: { token: REDACTED },
      bytes: REDACTED,
      safe: "kept",
    });
    expect(redacted[2]).toEqual([{ email: REDACTED }, REDACTED]);
    expect(JSON.stringify(redacted)).not.toContain("synthetic-password");
    expect(JSON.stringify(redacted)).not.toContain("synthetic-token");
  });

  it("marks a Map that contains itself and a Set that contains itself", () => {
    const map = new Map<string, unknown>();
    map.set("self", map);

    const set = new Set<unknown>();
    set.add(set);

    expect(redactValue(map)).toEqual({ self: CIRCULAR });
    expect(redactValue(set)).toEqual([CIRCULAR]);
  });

  it("redacts a repeated object once per position without leaking on revisit", () => {
    const shared = { email: SYNTHETIC_EMAIL };

    expect(redactValue({ first: shared, second: shared })).toEqual({
      first: { email: REDACTED },
      second: { email: REDACTED },
    });
  });
});

/* -------------------------------------------------------------------------- */
/* redact.ts: string patterns                                                */
/* -------------------------------------------------------------------------- */

describe("redactString credential patterns", () => {
  it("redacts HTTP Basic credentials while keeping the scheme label", () => {
    expect(BASIC_CREDENTIAL.length).toBeGreaterThanOrEqual(8);
    expect(redactString(`Authorization: Basic ${BASIC_CREDENTIAL}`)).toBe(
      "Authorization: Basic [REDACTED]",
    );
    expect(redactString(`authorization: basic ${BASIC_CREDENTIAL}`)).toBe(
      "authorization: Basic [REDACTED]",
    );
  });

  it("redacts Basic credentials surrounded by punctuation", () => {
    expect(redactString("[Basic dXNlcjpwYXNz]")).toBe("[Basic [REDACTED]]");
    expect(redactString("curl -H 'Basic dXNlcjpwYXNz'")).toBe(
      "curl -H 'Basic [REDACTED]'",
    );
  });

  it("does not leave Basic credential fragments behind", () => {
    const output = redactString(`Basic ${BASIC_CREDENTIAL}`);
    expect(output).not.toContain(BASIC_CREDENTIAL.slice(0, 6));
    expect(output).toBe("Basic [REDACTED]");
  });
});

describe("redactString 16KB adversarial budget", () => {
  const cases: Array<[string, string]> = [
    ["single long query secret", `?token=${"a".repeat(16384)}`],
    [
      "many query secrets",
      "?token=aaaa&code=bbbb&secret=cccc&key=dddd&sig=eeee&".repeat(400),
    ],
    ["email flood", `${SYNTHETIC_EMAIL} `.repeat(900)],
    ["hex flood", "a1b2c3d4".repeat(2048)],
    ["postgres URL flood", "postgres://u:p@127.0.0.1:5432/db ".repeat(500)],
    ["invite path flood", "/invite/aaaaaaaa ".repeat(1000)],
    ["basic auth flood", "Basic dXNlcjpwYXNz ".repeat(900)],
    [
      "mixed junk page",
      (`${"x".repeat(40)}@${"y".repeat(40)}?token=z&page=2 `).repeat(200),
    ],
  ];

  it("redacts every adversarial 16KB input in under 100ms", () => {
    // Warm the regex engine so the first case is not billed for compilation.
    redactString(`${SYNTHETIC_EMAIL} ?token=warmup`);

    const overBudget: string[] = [];
    for (const [label, input] of cases) {
      expect(input.length).toBeGreaterThan(16000);

      const started = performance.now();
      const output = redactString(input);
      const elapsedMs = performance.now() - started;

      if (elapsedMs >= 100) {
        overBudget.push(`${label}=${elapsedMs.toFixed(1)}ms`);
      }
      expect(output.length).toBeLessThan(2048 + TRUNCATED.length + 1);
    }

    expect(overBudget).toEqual([]);
  });

  it("redacts a 16KB truncated-JWT flood in under 100ms", () => {
      // redact.ts:127 JWT_PATTERN starts with `eyJ` then needs three dot-separated
      // runs. On input with no dot at all, every "eyJ" start re-scans to end of
      // string: O(n^2). Measured "eyJ"-flood best-of-3: 2KB=2.1ms, 4KB=8.2ms,
      // 8KB=34.6ms, 16KB=163.3ms (4x per doubling). MAX_INPUT_LENGTH caps it at
      // 16KB, i.e. ~6 such log lines/sec block one Node event loop.
      const input = "eyJ".repeat(5461) + "A";

      const started = performance.now();
      redactString(input);
      const elapsedMs = performance.now() - started;

      expect(elapsedMs).toBeLessThan(100);
    },
  );

  it("keeps the redaction cap ahead of the truncation cap", () => {
    const input = `${"y".repeat(16300)}?token=zzzzsyntheticsecret`;

    const output = redactString(input);
    expect(output).not.toContain("zzzzsyntheticsecret");
    expect(output.endsWith(TRUNCATED)).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/* redact.ts: error shapes                                                   */
/* -------------------------------------------------------------------------- */

describe("redactError adversarial shapes", () => {
  it("survives a circular cause chain and never serializes it", () => {
    const error = new Error(`delivery failed for ${SYNTHETIC_EMAIL}`);
    (error as Error & { cause?: unknown }).cause = error;

    expect(redactError(error)).toEqual({
      name: "Error",
      message: `delivery failed for ${REDACTED_EMAIL}`,
    });
    expect(() => JSON.stringify(redactValue({ error }))).not.toThrow();
    expect(JSON.stringify(redactValue({ error }))).not.toContain(
      SYNTHETIC_EMAIL,
    );
  });

  it("redacts secrets smuggled into name and code", () => {
    const error = Object.assign(new Error("plain failure"), {
      name: `AuthError for ${SYNTHETIC_EMAIL}`,
      code: "token=synthetic-token-value",
    });

    expect(redactError(error)).toEqual({
      name: `AuthError for ${REDACTED_EMAIL}`,
      message: "plain failure",
      code: "token=[REDACTED]",
    });
  });

  it("drops non-finite and non-scalar codes instead of stringifying garbage", () => {
    expect(redactError({ message: "boom", code: Number.NaN })).toEqual({
      name: "Error",
      message: "boom",
    });
    expect(
      redactError({ message: "boom", code: Number.POSITIVE_INFINITY }),
    ).toEqual({ name: "Error", message: "boom" });
    expect(redactError({ message: "boom", code: { nested: "x" } })).toEqual({
      name: "Error",
      message: "boom",
    });
  });

  it("caps oversized names and codes", () => {
    const error = Object.assign(new Error("boom"), {
      name: "n".repeat(20000),
      code: "c".repeat(20000),
    });

    const redacted = redactError(error);
    expect(redacted.name.length).toBeLessThan(2100);
    expect(redacted.code?.length ?? 0).toBeLessThan(2100);
    expect(redacted.name.endsWith(TRUNCATED)).toBe(true);
  });

  it("handles a null-prototype error-like object without a prototype chain", () => {
    const bare: Record<string, unknown> = Object.create(null);
    bare.message = `failed for ${SYNTHETIC_EMAIL}`;

    expect(redactError(bare)).toEqual({
      name: "Error",
      message: `failed for ${REDACTED_EMAIL}`,
    });
  });
});

/* -------------------------------------------------------------------------- */
/* logger.ts: envelope integrity                                             */
/* -------------------------------------------------------------------------- */

describe("formatLogEntry envelope integrity", () => {
  it("cannot be spoofed through Map metadata", () => {
    const meta = new Map<unknown, unknown>([
      ["level", "error"],
      ["event", "spoofed.event"],
      ["timestamp", "1999-01-01T00:00:00.000Z"],
      ["statusCode", 418],
    ]);

    const parsed = JSON.parse(
      formatLogEntry("info", "real.event", meta as unknown as Record<string, unknown>),
    ) as Record<string, unknown>;

    expect(parsed.level).toBe("info");
    expect(parsed.event).toBe("real.event");
    expect(parsed.timestamp).not.toBe("1999-01-01T00:00:00.000Z");
    expect(Number.isNaN(Date.parse(String(parsed.timestamp)))).toBe(false);
    expect(parsed.statusCode).toBe(418);
  });

  it("cannot be spoofed through null-prototype metadata", () => {
    const meta: Record<string, unknown> = Object.create(null);
    meta.level = "error";
    meta.event = "spoofed.event";
    meta.timestamp = "1999-01-01T00:00:00.000Z";

    const parsed = JSON.parse(
      formatLogEntry("warn", "real.event", meta),
    ) as Record<string, unknown>;

    expect(parsed.level).toBe("warn");
    expect(parsed.event).toBe("real.event");
    expect(parsed.timestamp).not.toBe("1999-01-01T00:00:00.000Z");
  });

  it("cannot be spoofed through a __proto__ payload or pollute Object.prototype", () => {
    const meta = JSON.parse(
      '{"__proto__":{"level":"error","event":"spoofed"},"statusCode":418}',
    ) as Record<string, unknown>;

    const parsed = JSON.parse(
      formatLogEntry("warn", "real.event", meta),
    ) as Record<string, unknown>;

    expect(parsed.level).toBe("warn");
    expect(parsed.event).toBe("real.event");
    expect(parsed.statusCode).toBe(418);
    expect(({} as Record<string, unknown>).level).toBeUndefined();
    expect(({} as Record<string, unknown>).event).toBeUndefined();
  });

  it("wraps non-object metadata instead of dropping it", () => {
    const asString = JSON.parse(
      formatLogEntry("info", "x", SYNTHETIC_EMAIL as unknown as Record<string, unknown>),
    ) as Record<string, unknown>;
    expect(asString.meta).toBe(REDACTED_EMAIL);

    const asArray = JSON.parse(
      formatLogEntry("info", "x", [
        SYNTHETIC_EMAIL,
      ] as unknown as Record<string, unknown>),
    ) as Record<string, unknown>;
    expect(asArray.meta).toEqual([REDACTED_EMAIL]);
  });

  it("keeps a 16KB metadata payload bounded and single-line", () => {
    const line = formatLogEntry("error", "huge.payload", {
      detail: "z".repeat(20000),
      error: new Error("e".repeat(20000)),
    });

    expect(line).not.toContain("\n");
    expect(line.length).toBeLessThan(8192);
    expect(() => JSON.parse(line)).not.toThrow();
    expect((JSON.parse(line) as Record<string, unknown>).level).toBe("error");
  });

  it("redacts an event name that carries an invite token", () => {
    const parsed = JSON.parse(
      formatLogEntry(
        "warn",
        "opened /invite/aBcD1234eFgH5678 by synthetic@example.test",
      ),
    ) as Record<string, unknown>;

    expect(parsed.event).toBe(
      `opened /invite/${REDACTED} by ${REDACTED_EMAIL}`,
    );
  });

  it("writes error lines with a circular cause through console.error once", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error(`failed for ${SYNTHETIC_EMAIL}`);
    (error as Error & { cause?: unknown }).cause = error;

    logger.error("task9.failed", { error, statusCode: 500 });

    expect(spy).toHaveBeenCalledTimes(1);
    const raw = String(spy.mock.calls[0]?.[0]);
    expect(raw).not.toContain("\n");
    expect(raw).not.toContain(SYNTHETIC_EMAIL);
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(parsed.level).toBe("error");
    expect(parsed.event).toBe("task9.failed");
    expect(parsed.statusCode).toBe(500);
  });
});

/* -------------------------------------------------------------------------- */
/* rate-limit.ts: IP normalization                                          */
/* -------------------------------------------------------------------------- */

describe("normalizeClientIp IPv4-mapped equivalence", () => {
  it("collapses every spelling of one mapped client into one bucket", () => {
    const dotted = normalizeClientIp("192.0.2.1");

    expect(dotted).toBe("192.0.2.1");
    expect(normalizeClientIp("::ffff:192.0.2.1")).toBe(dotted);
    expect(normalizeClientIp("0:0:0:0:0:ffff:192.0.2.1")).toBe(dotted);
    expect(normalizeClientIp("0:0:0:0:0:FFFF:C000:0201")).toBe(dotted);
    expect(normalizeClientIp("::FFFF:192.0.2.1")).toBe(dotted);
  });

  it("never folds a mapped address into the generic all-zero /64 bucket", () => {
    const mapped = normalizeClientIp("0:0:0:0:0:ffff:192.0.2.1");

    expect(mapped).not.toBe(normalizeClientIp("::"));
    expect(mapped).not.toBe(normalizeClientIp("::1"));
    expect(normalizeClientIp("::")).toBe("0:0:0:0::/64");
  });

  it("collapses compressed, expanded and mixed-case spellings of one /64", () => {
    const compressed = normalizeClientIp("2001:db8:aaaa:bbbb::1");

    expect(compressed).toBe("2001:db8:aaaa:bbbb::/64");
    expect(
      normalizeClientIp("2001:0db8:AAAA:BBBB:0000:0000:0000:0001"),
    ).toBe(compressed);
    expect(
      normalizeClientIp("2001:DB8:AAAA:BBBB:ffff:ffff:ffff:ffff"),
    ).toBe(compressed);
    expect(normalizeClientIp("2001:db8:aaaa:bbbb::")).toBe(compressed);
  });

  it("keeps adjacent /64 prefixes in separate buckets", () => {
    expect(normalizeClientIp("2001:db8:aaaa:bbbb::1")).not.toBe(
      normalizeClientIp("2001:db8:aaaa:bbbc::1"),
    );
  });

  it("maps malformed IPv6 to the shared unknown bucket instead of a fresh key", () => {
    expect(normalizeClientIp("2001:db8:1:2:3:4:5:6:7")).toBe("unknown");
    expect(normalizeClientIp("2001:db8::1::2")).toBe("unknown");
    expect(normalizeClientIp("::ffff:not-an-ip")).toBe("unknown");
    expect(normalizeClientIp(" ::ffff:999.0.2.1 ")).toBe("unknown");
  });

  it("collapses the hex-mapped form ::ffff:c000:201 onto 192.0.2.1", () => {
      // normalizeClientIp() strips the literal "::ffff:" prefix and then requires
      // the remainder to be a dotted IPv4, so a valid hex-mapped address falls
      // through to the shared "unknown" bucket. Conservative (over-limits, never
      // bypasses) but inconsistent with the documented equivalence.
      expect(normalizeClientIp("::ffff:c000:201")).toBe("192.0.2.1");
    },
  );
});

describe("resolveClientIp platform-header trust", () => {
  it("ignores a spoofed x-forwarded-for on Vercel", () => {
    expect(
      resolveClientIp(
        new Headers({ "x-forwarded-for": "203.0.113.9" }),
        { VERCEL: "1" },
      ),
    ).toBe("unknown");
    expect(
      resolveClientIp(
        new Headers({ "x-forwarded-for": "203.0.113.9" }),
        { VERCEL_ENV: "production" },
      ),
    ).toBe("unknown");
  });

  it("prefers the platform header over spoofed headers on Vercel", () => {
    const headers = new Headers({
      "x-vercel-forwarded-for": "192.0.2.10",
      "x-forwarded-for": "203.0.113.9",
      "x-real-ip": "198.51.100.7",
    });

    expect(resolveClientIp(headers, { VERCEL: "1" })).toBe("192.0.2.10");
  });

  it("takes the first valid entry from a comma-padded platform header", () => {
    const headers = new Headers({
      "x-vercel-forwarded-for": " ,, not-an-ip , 198.51.100.4 , 10.0.0.1",
    });

    expect(resolveClientIp(headers, { VERCEL: "1" })).toBe("198.51.100.4");
  });

  it("treats a whitespace-only platform header as absent", () => {
    const headers = new Headers({
      "x-vercel-forwarded-for": "   ",
      "x-real-ip": "198.51.100.7",
    });

    expect(resolveClientIp(headers, { VERCEL: "1" })).toBe("198.51.100.7");
  });

  it("normalizes the expanded mapped form arriving in a header", () => {
    const headers = new Headers({
      "x-vercel-forwarded-for": "0:0:0:0:0:ffff:192.0.2.1",
    });

    expect(resolveClientIp(headers, { VERCEL: "1" })).toBe("192.0.2.1");
  });

  it("still honours x-forwarded-for outside Vercel (local dev)", () => {
    const headers = new Headers({ "x-forwarded-for": "5.6.7.8, 10.0.0.1" });

    expect(resolveClientIp(headers, {})).toBe("5.6.7.8");
  });
});

/* -------------------------------------------------------------------------- */
/* rate-limit.ts: keying and rule validation                                */
/* -------------------------------------------------------------------------- */

describe("hashRateLimitKey fail-closed keying", () => {
  it("throws for a whitespace-only secret in production", () => {
    vi.stubEnv("NODE_ENV", "production");

    for (const secret of ["", "   ", "\t\n ", "\u00A0"]) {
      vi.stubEnv("BETTER_AUTH_SECRET", secret);
      expect(() => hashRateLimitKey("api:test", "192.0.2.1")).toThrow(
        /BETTER_AUTH_SECRET/,
      );
    }
  });

  it("uses the dev-only key outside production", () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("BETTER_AUTH_SECRET", "   ");

    expect(hashRateLimitKey("api:test", "192.0.2.1")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("never embeds the identifier in the digest input", () => {
    const key = hashRateLimitKey("api:invites:accept:ip", "192.0.2.1");
    expect(key).not.toContain("192.0.2.1");
    expect(key).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("PostgresRateLimitStore rule validation", () => {
  const store = new PostgresRateLimitStore();

  const invalidRules: Array<[string, RateLimitRule]> = [
    ["a zero window", { windowSeconds: 0, max: 1 }],
    ["a negative window", { windowSeconds: -60, max: 1 }],
    ["a fractional window", { windowSeconds: 1.5, max: 1 }],
    ["a NaN window", { windowSeconds: Number.NaN, max: 1 }],
    ["an infinite window", { windowSeconds: Number.POSITIVE_INFINITY, max: 1 }],
    ["a zero max", { windowSeconds: 60, max: 0 }],
    ["a negative max", { windowSeconds: 60, max: -1 }],
    ["a fractional max", { windowSeconds: 60, max: 2.5 }],
  ];

  it.each(invalidRules)(
    "rejects %s with RangeError before touching Postgres",
    async (_label, rule) => {
      await expect(store.consume("task9:invalid-rule", rule)).rejects.toBeInstanceOf(
        RangeError,
      );
    },
  );

  it("clamps a negative Better Auth rule up to one instead of throwing", async () => {
    const consume = vi
      .fn()
      .mockResolvedValue({ allowed: true, remaining: 0, retryAfterSeconds: null });

    const storage = createBetterAuthRateLimitStorage({ consume });
    await storage.consume("127.0.0.1|/sign-in/email", { window: -30, max: -2 });

    expect(consume).toHaveBeenCalledWith(expect.any(String), {
      windowSeconds: 1,
      max: 1,
    });
  });
});

/* -------------------------------------------------------------------------- */
/* account-delete-schemas.ts                                                */
/* -------------------------------------------------------------------------- */

describe("deleteAccountSchema boundaries", () => {
  const invalidPayloads: Array<[string, unknown]> = [
    ["a lowercase phrase", { confirmation: "delete" }],
    ["a leading-space phrase", { confirmation: " DELETE" }],
    ["a trailing-space phrase", { confirmation: "DELETE " }],
    ["an invisible-suffixed phrase", { confirmation: "DELETE\u200B" }],
    ["a missing phrase", {}],
    ["an unexpected field", { confirmation: "DELETE", userId: "someone-else" }],
    ["an empty password", { confirmation: "DELETE", password: "" }],
    ["a whitespace-only password", { confirmation: "DELETE", password: "   " }],
    [
      "an oversized password",
      { confirmation: "DELETE", password: "p".repeat(129) },
    ],
    ["a malformed email", { confirmation: "DELETE", email: "not-an-email" }],
    ["a blank email", { confirmation: "DELETE", email: "   " }],
    ["a null body", null],
    ["an array body", []],
  ];

  it.each(invalidPayloads)("rejects %s", (_label, payload) => {
    expect(deleteAccountSchema.safeParse(payload).success).toBe(false);
  });

  it("keeps password whitespace and trims the email", () => {
    const parsed = deleteAccountSchema.parse({
      confirmation: "DELETE",
      password: "  synthetic pass  ",
      email: "  Synthetic@Example.test  ",
    });

    expect(parsed.password).toBe("  synthetic pass  ");
    expect(parsed.email).toBe("Synthetic@Example.test");
  });

  it("accepts an email-only payload and a password-only payload", () => {
    expect(
      deleteAccountSchema.safeParse({
        confirmation: "DELETE",
        email: SYNTHETIC_EMAIL,
      }).success,
    ).toBe(true);
    expect(
      deleteAccountSchema.safeParse({
        confirmation: "DELETE",
        password: "synthetic-password",
      }).success,
    ).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/* scripts/security-check.mjs                                               */
/* -------------------------------------------------------------------------- */

const FORCE_DYNAMIC = 'export const dynamic = "force-dynamic";';
const NO_STORE = 'const headers = { "Cache-Control": "no-store" };';
const SESSION_GUARD = "await requireApiSession();";

const temporaryRoots: string[] = [];

function createRepo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "owncycle-task9-"));
  temporaryRoots.push(root);

  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = join(root, relativePath);
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, content, "utf8");
  }

  return root;
}

function rulesFor(root: string): string[] {
  return runSecurityChecks(root).violations.map(
    (violation: { rule: string }) => violation.rule,
  );
}

afterEach(() => {
  while (temporaryRoots.length > 0) {
    const root = temporaryRoots.pop();
    if (root !== undefined) {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

describe("runSecurityChecks comment boundaries", () => {
  it("flags a route whose only session guard is commented out", () => {
    const root = createRepo({
      "src/app/api/periods/route.ts": [
        FORCE_DYNAMIC,
        NO_STORE,
        "export async function GET() {",
        `  // ${SESSION_GUARD}`,
        "  return Response.json({});",
        "}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual(["api-auth-guard"]);
  });

  it("flags a route whose only session guard is inside a block comment", () => {
    const root = createRepo({
      "src/app/api/periods/route.ts": [
        FORCE_DYNAMIC,
        NO_STORE,
        "export async function GET() {",
        `  /* ${SESSION_GUARD} */`,
        "  return Response.json({});",
        "}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual(["api-auth-guard"]);
  });

  it("flags a route whose only no-store is commented out", () => {
    const root = createRepo({
      "src/app/api/periods/route.ts": [
        FORCE_DYNAMIC,
        SESSION_GUARD,
        "export async function GET() {",
        "  // Response headers: Cache-Control: no-store",
        "  return Response.json({});",
        "}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual(["api-no-store"]);
  });

  it("flags a route whose only no-store is inside a block comment", () => {
    const root = createRepo({
      "src/app/api/periods/route.ts": [
        FORCE_DYNAMIC,
        SESSION_GUARD,
        "/* Cache-Control: no-store */",
        "export async function GET() {",
        "  return Response.json({});",
        "}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual(["api-no-store"]);
  });

  it("accepts a route with a real guard and a real no-store header", () => {
    const root = createRepo({
      "src/app/api/periods/route.ts": [
        FORCE_DYNAMIC,
        NO_STORE,
        "export async function GET() {",
        `  ${SESSION_GUARD}`,
        "  return Response.json({});",
        "}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual([]);
  });

  it("flags a cron route whose CRON_SECRET check is commented out", () => {
    const root = createRepo({
      "src/app/api/cron/reminders/route.ts": [
        FORCE_DYNAMIC,
        NO_STORE,
        "// const secret = process.env.CRON_SECRET;",
        "timingSafeEqual(a, b);",
        "export function GET() {}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual(["cron-secret-timing-safe"]);
  });

  it("keeps https:// intact while stripping comments", () => {
    const root = createRepo({
      "src/app/api/periods/route.ts": [
        FORCE_DYNAMIC,
        'const origin = "https://owncycle.example";',
        SESSION_GUARD,
        "export async function GET() {",
        "  // Only the platform headers are trusted here.",
        '  return Response.json({ origin, headers: { "Cache-Control": "no-store" } });',
        "}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual([]);
  });
});

describe("runSecurityChecks multi-line Link boundaries", () => {
  it("flags a multi-line Link to /partner/ without prefetch", () => {
    const root = createRepo({
      "src/app/(app)/dashboard/page.tsx": [
        'import Link from "next/link";',
        "export default function Page() {",
        "  return (",
        "    <Link",
        "      href={`/partner/${ownerId}`}",
        "      className={`${buttonClasses(\"secondary\")} w-full`}",
        "      onClick={() => setOpen(true)}",
        "    >",
        "      Open",
        "    </Link>",
        "  );",
        "}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual(["partner-link-no-prefetch"]);
  });

  it("accepts a multi-line Link with a spaced prefetch={ false }", () => {
    const root = createRepo({
      "src/app/(app)/dashboard/page.tsx": [
        'import Link from "next/link";',
        "export default function Page() {",
        "  return (",
        "    <Link",
        '      aria-label="owner > partner"',
        "      href={`/partner/${ownerId}`}",
        "      prefetch = { false }",
        "    >",
        "      Open",
        "    </Link>",
        "  );",
        "}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual([]);
  });

  it("flags prefetch={true} on a partner Link", () => {
    const root = createRepo({
      "src/app/(app)/dashboard/page.tsx": [
        'import Link from "next/link";',
        "export default function Page() {",
        "  return (",
        '    <Link href={`/partner/${ownerId}`} prefetch={true}>',
        "      Open",
        "    </Link>",
        "  );",
        "}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual(["partner-link-no-prefetch"]);
  });

  it("does not accept prefetch={false} set on a wrapping element", () => {
    const root = createRepo({
      "src/app/(app)/dashboard/page.tsx": [
        'import Link from "next/link";',
        "export default function Page() {",
        "  return (",
        "    <div prefetch={false}>",
        '      <Link href={`/partner/${ownerId}`}>Open</Link>',
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual(["partner-link-no-prefetch"]);
  });

  it("ignores a Link whose href is not a literal partner path", () => {
    const root = createRepo({
      "src/app/(app)/dashboard/page.tsx": [
        'import Link from "next/link";',
        "export default function Page({ destination }: { destination: string }) {",
        "  return <Link href={destination}>Open</Link>;",
        "}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual([]);
  });

  it("does not confuse <LinkGroup> with <Link", () => {
    const root = createRepo({
      "src/app/(app)/dashboard/page.tsx": [
        'import { LinkGroup } from "@/components/nav";',
        "export default function Page() {",
        '  return <LinkGroup href="/partner/abc">Open</LinkGroup>;',
        "}",
      ].join("\n"),
    });

    expect(rulesFor(root)).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/* scripts/ai-security-review.mjs                                           */
/* -------------------------------------------------------------------------- */

const API_KEY = "opencode-task9-key-1234567890";

function diffFor(path: string): string {
  return [
    `diff --git a/${path} b/${path}`,
    "index 1111111..2222222 100644",
    `--- a/${path}`,
    `+++ b/${path}`,
    "@@ -1,1 +1,2 @@",
    " context",
    "+added line",
    "",
  ].join("\n");
}

function mockFetch(content: string | null) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const impl = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content } }] }),
    };
  };
  return { impl: impl as unknown as typeof fetch, calls };
}

const PASSING_REVIEW = JSON.stringify({ summary: "Clean", findings: [] });

describe("filterReviewDiff exclusion boundaries", () => {
  it("drops env variants, private notes and the lockfile but keeps .env.example", () => {
    const raw = [
      diffFor(".env.local"),
      diffFor(".env.production"),
      diffFor("private/secret.md"),
      diffFor("package-lock.json"),
      diffFor(".env.example"),
      diffFor("src/lib/redact.ts"),
    ].join("");

    const result = filterReviewDiff(raw);

    expect(result.excludedFiles).toEqual([
      ".env.local",
      ".env.production",
      "private/secret.md",
      "package-lock.json",
    ]);
    expect(result.diff).toContain("b/.env.example");
    expect(result.diff).toContain("b/src/lib/redact.ts");
    expect(result.diff).not.toContain("private/secret.md");
    expect(result.diff).not.toContain("package-lock.json");
  });

  it("matches a nested private directory and a nested .env.example", () => {
    const raw = [
      diffFor("docs/private/secret.md"),
      diffFor("apps/web/.env.example"),
      diffFor("docs/privateer/notes.ts"),
    ].join("");

    const result = filterReviewDiff(raw);

    expect(result.excludedFiles).toEqual(["docs/private/secret.md"]);
    expect(result.diff).toContain("b/apps/web/.env.example");
    expect(result.diff).toContain("b/docs/privateer/notes.ts");
  });

  it("matches on the destination path, so a rename out of .env is reviewed", () => {
    const moved = [
      "diff --git a/.env b/docs/env-reference.md",
      "similarity index 90%",
      "rename from .env",
      "rename to docs/env-reference.md",
      "",
    ].join("\n");

    const result = filterReviewDiff(moved);

    expect(result.excludedFiles).toEqual([".env"]);
    expect(result.diff).toBe("");
  });

  it("treats a non-positive maxChars as the default cap", () => {
    const result = filterReviewDiff(diffFor("src/lib/redact.ts"), 0);

    expect(result.truncated).toBe(false);
    expect(result.diff).toContain("b/src/lib/redact.ts");
  });
});

describe("runAiSecurityReview key and failure boundaries", () => {
  it("skips without calling the API for an empty key", async () => {
    const fetchImpl = vi.fn();

    const result = await runAiSecurityReview({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      env: { OPENCODE_API_KEY: "" },
      diffText: diffFor("src/lib/redact.ts"),
    });

    expect(result).toEqual({
      status: "skipped",
      exitCode: 0,
      reason: "missing-or-placeholder-api-key",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("skips a whitespace-only key instead of sending an empty bearer token", async () => {
    const fetchImpl = vi.fn();

    const result = await runAiSecurityReview({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      env: { OPENCODE_API_KEY: "   \t  " },
      diffText: diffFor("src/lib/redact.ts"),
    });

    expect(result.status).toBe("skipped");
    expect(result.exitCode).toBe(0);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("redacts a key that fails mid-flight, including regex metacharacters", async () => {
    const trickyKey = "sk.+*task9(key)";
    const leaky = async () => {
      throw new Error(`socket hang up while using ${trickyKey} at ${"z".repeat(400)}`);
    };

    const result = await runAiSecurityReview({
      fetchImpl: leaky as unknown as typeof fetch,
      env: { OPENCODE_API_KEY: trickyKey },
      diffText: diffFor("src/lib/redact.ts"),
    });

    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(1);
    expect(result.error).toBeDefined();
    const error = String(result.error);
    expect(error).not.toContain(trickyKey);
    expect(error).toContain("[REDACTED]");
    expect(error.length).toBeLessThanOrEqual(301);
    expect(JSON.stringify(result)).not.toContain(trickyKey);
  });

  it("redacts a non-Error rejection mid-flight", async () => {
    const leaky = async () => {
      throw `${API_KEY} exploded`;
    };

    const result = await runAiSecurityReview({
      fetchImpl: leaky as unknown as typeof fetch,
      env: { OPENCODE_API_KEY: API_KEY },
      diffText: diffFor("src/lib/redact.ts"),
    });

    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(1);
    expect(String(result.error)).not.toContain(API_KEY);
  });

  it("fails closed when the response body cannot be parsed", async () => {
    const impl = async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError("unexpected end of JSON input");
      },
    });

    const result = await runAiSecurityReview({
      fetchImpl: impl as unknown as typeof fetch,
      env: { OPENCODE_API_KEY: API_KEY },
      diffText: diffFor("src/lib/redact.ts"),
    });

    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(1);
    expect(String(result.error)).toContain("JSON");
  });

  it("fails closed when the model returns an empty review", async () => {
    const { impl } = mockFetch("   ");

    const result = await runAiSecurityReview({
      fetchImpl: impl,
      env: { OPENCODE_API_KEY: API_KEY },
      diffText: diffFor("src/lib/redact.ts"),
    });

    expect(result.status).toBe("failed");
    expect(result.exitCode).toBe(1);
    expect(String(result.error)).toContain("empty");
  });
});

describe("runAiSecurityReview overrides", () => {
  it("honours AI_REVIEW_BASE_URL and AI_REVIEW_MODEL over the defaults", async () => {
    const { impl, calls } = mockFetch(PASSING_REVIEW);

    const result = await runAiSecurityReview({
      fetchImpl: impl,
      env: {
        OPENCODE_API_KEY: API_KEY,
        AI_REVIEW_BASE_URL: "https://review.example/v1///",
        AI_REVIEW_MODEL: "synthetic-review-model",
        OPENCODE_BASE_URL: "https://ignored.example/v1",
        OPENCODE_MODEL: "ignored-model",
      },
      diffText: diffFor("src/lib/redact.ts"),
    });

    expect(result.status).toBe("completed");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://review.example/v1/chat/completions");

    const body = JSON.parse(String(calls[0].init.body)) as {
      model: string;
      messages: Array<{ role: string; content: string }>;
    };
    expect(body.model).toBe("synthetic-review-model");
    expect(body.messages[1].content).toContain("synthetic-review-model");
    expect(result.markdown).toContain("synthetic-review-model");
    expect(String(result.markdown)).not.toContain(DEFAULT_MODEL);
    expect(String(result.markdown)).not.toContain("ignored-model");
  });

  it("falls back to the OPENCODE_* variables", async () => {
    const { impl, calls } = mockFetch(PASSING_REVIEW);

    await runAiSecurityReview({
      fetchImpl: impl,
      env: {
        OPENCODE_API_KEY: API_KEY,
        OPENCODE_BASE_URL: "https://fallback.example/v1",
        OPENCODE_MODEL: "fallback-model",
      },
      diffText: diffFor("src/lib/redact.ts"),
    });

    expect(calls[0].url).toBe("https://fallback.example/v1/chat/completions");
    const body = JSON.parse(String(calls[0].init.body)) as { model: string };
    expect(body.model).toBe("fallback-model");
  });

  it("uses the documented defaults when no override is set", async () => {
    const { impl, calls } = mockFetch(PASSING_REVIEW);

    await runAiSecurityReview({
      fetchImpl: impl,
      env: { OPENCODE_API_KEY: API_KEY },
      diffText: diffFor("src/lib/redact.ts"),
    });

    expect(calls[0].url).toBe(`${DEFAULT_BASE_URL}/chat/completions`);
    const body = JSON.parse(String(calls[0].init.body)) as { model: string };
    expect(body.model).toBe(DEFAULT_MODEL);
  });

  it("falls back to the default base URL when AI_REVIEW_BASE_URL is whitespace", async () => {
      // scripts/ai-security-review.mjs:348 uses `env.AI_REVIEW_BASE_URL || ...`
      // so a whitespace-only value is truthy, survives .trim().replace(/\/+$/, "")
      // as "", and the request goes to the relative "/chat/completions".
      // AI_REVIEW_MODEL handles this correctly by re-checking after trim.
      const { impl, calls } = mockFetch(PASSING_REVIEW);

      await runAiSecurityReview({
        fetchImpl: impl,
        env: { OPENCODE_API_KEY: API_KEY, AI_REVIEW_BASE_URL: "   " },
        diffText: diffFor("src/lib/redact.ts"),
      });

      expect(calls[0].url).toBe(`${DEFAULT_BASE_URL}/chat/completions`);
    },
  );
});

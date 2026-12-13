import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isSensitiveKey,
  REDACTED,
  REDACTED_EMAIL,
  REDACTED_SECRET,
  REDACTED_URL,
  redactError,
  redactEvent,
  redactString,
  redactValue,
} from "@/lib/redact";
import { formatLogEntry, logger } from "@/lib/logger";

const JWT =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";
const KEK_HEX = "a1b2c3d4e5f6".repeat(5) + "abcd";
const UUID = "9f8e7d6c-5b4a-3210-9f8e-7d6c5b4a3210";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("redactString", () => {
  it("redacts invite tokens and keeps the rest of the URL", () => {
    const full = "https://owncycle.brandondam.dev/invite/AbCd1234efGh";
    expect(redactString(full)).toBe(
      "https://owncycle.brandondam.dev/invite/[REDACTED]",
    );
    expect(redactString("/invite/abc12345xyz")).toBe("/invite/[REDACTED]");
    expect(redactString("/invite/abc")).toBe("/invite/abc");
  });

  it("redacts bearer credentials case-insensitively", () => {
    expect(redactString("Authorization: Bearer abc.def-123")).toBe(
      "Authorization: Bearer [REDACTED]",
    );
    expect(redactString("authorization: bearer abc123")).toBe(
      "authorization: Bearer [REDACTED]",
    );
    expect(redactString("Authorization: Basic dXNlcjpwYXNz")).toBe(
      "Authorization: Basic [REDACTED]",
    );
  });

  it("redacts secret query, form and cookie-style parameters", () => {
    const input =
      "GET /api/verify?token=abc123&state=xyz&page=2&code=1&key=2&sig=3&signature=4&auth=5&password=6&secret=7";
    const output = redactString(input);
    expect(output).toContain("token=[REDACTED]");
    expect(output).toContain("state=[REDACTED]");
    expect(output).toContain("code=[REDACTED]");
    expect(output).toContain("key=[REDACTED]");
    expect(output).toContain("sig=[REDACTED]");
    expect(output).toContain("signature=[REDACTED]");
    expect(output).toContain("auth=[REDACTED]");
    expect(output).toContain("password=[REDACTED]");
    expect(output).toContain("secret=[REDACTED]");
    expect(output).toContain("page=2");
  });

  it("redacts parameters at the start of a string", () => {
    expect(redactString("token=abc123")).toBe("token=[REDACTED]");
  });

  it("redacts postgres connection strings in both schemes", () => {
    expect(
      redactString("postgresql://owncycle:hunter2@db.internal:5432/cycle?sslmode=require"),
    ).toBe(REDACTED_URL);
    expect(redactString("connect postgres://user:pass@host:5432/db failed")).toBe(
      `connect ${REDACTED_URL} failed`,
    );
  });

  it("redacts email addresses", () => {
    expect(redactString("contact demo@example.com for help")).toBe(
      `contact ${REDACTED_EMAIL} for help`,
    );
  });

  it("redacts JWTs before generic hex runs", () => {
    expect(redactString(`token ${JWT}`)).toBe(`token ${REDACTED_SECRET}`);
  });

  it("redacts long hex secrets but leaves UUIDs intact", () => {
    expect(redactString(`KEK=${KEK_HEX}`)).toBe(`KEK=${REDACTED_SECRET}`);
    expect(redactString(UUID)).toBe(UUID);
    expect(redactString("b".repeat(31))).toBe("b".repeat(31));
  });

  it("leaves ordinary log text untouched", () => {
    const plain = "POST /api/periods 201 12ms";
    expect(redactString(plain)).toBe(plain);
    expect(redactString("")).toBe("");
  });

  it("truncates long strings after redaction", () => {
    const output = redactString("x".repeat(5000));
    expect(output.length).toBe(2048 + "...[TRUNCATED]".length);
    expect(output.endsWith("...[TRUNCATED]")).toBe(true);
  });

  it("never leaves a long secret near the truncation boundary raw", () => {
    const secret = "s".repeat(100);
    const output = redactString(`${"x".repeat(2040)}?token=${secret}`);
    expect(output).not.toContain(secret);
    expect(output.endsWith("...[TRUNCATED]")).toBe(true);
  });

  it("drops secrets beyond the pre-scan cap instead of leaking them", () => {
    const output = redactString(`${"y".repeat(17000)}?token=zzzzsecret`);
    expect(output).not.toContain("zzzzsecret");
    expect(output.length).toBeLessThan(16384);
  });
});

describe("isSensitiveKey", () => {
  const sensitiveKeys = [
    "password",
    "passwd",
    "pass",
    "secret",
    "token",
    "tokenHash",
    "authorization",
    "cookie",
    "setCookie",
    "apiKey",
    "x-api-key",
    "sessionToken",
    "refreshToken",
    "accessToken",
    "idToken",
    "wrappedDek",
    "dek",
    "kek",
    "p256dh",
    "auth",
    "endpoint",
    "signature",
    "cronSecret",
    "vapidPrivateKey",
    "databaseUrl",
    "directUrl",
    "ip",
    "ipAddress",
    "x-forwarded-for",
    "x-real-ip",
    "x-vercel-forwarded-for",
    "body",
    "rawBody",
    "requestBody",
    "payload",
    "email",
    "to",
    "privateNote",
    "privateNoteEncrypted",
    "note",
    "notes",
    "flowLevel",
    "flow",
    "dayFlow",
    "days",
    "startDate",
    "endDate",
    "periods",
    "period",
    "cycle",
    "cycles",
    "includeLongGap",
    "estimatedStart",
    "estimatedEnd",
    "windowStart",
    "windowEnd",
    "health",
    "userToken",
    "clientSecret",
    "newPassword",
    "sessionCookie",
    "contactEmail",
    "signingKey",
    "partnerNote",
    "responseBody",
  ];

  it.each(sensitiveKeys)("treats %s as sensitive", (key) => {
    expect(isSensitiveKey(key)).toBe(true);
  });

  const safeKeys = [
    "statusCode",
    "method",
    "path",
    "route",
    "event",
    "eventKey",
    "level",
    "timestamp",
    "scope",
    "action",
    "errorCode",
    "code",
    "name",
    "durationMs",
    "count",
    "retryAfterSeconds",
    "bucketScope",
    "userId",
    "id",
  ];

  it.each(safeKeys)("treats %s as safe", (key) => {
    expect(isSensitiveKey(key)).toBe(false);
  });
});

describe("redactError", () => {
  it("redacts message secrets and never exposes stack or cause", () => {
    const error = new Error("failed for demo@example.com at /api/verify?token=abc123");
    error.stack = "Error: demo@example.com\n    at handler (demo@example.com:1:1)";

    const redacted = redactError(error);
    expect(redacted.name).toBe("Error");
    expect(redacted.message).toBe(
      `failed for ${REDACTED_EMAIL} at /api/verify?token=${REDACTED}`,
    );
    expect(redacted).not.toHaveProperty("stack");
    expect(JSON.stringify(redacted)).not.toContain("demo@example.com");
  });

  it("keeps safe string and numeric codes", () => {
    const prismaLike = Object.assign(new Error("Unique constraint failed"), {
      code: "P2002",
    });
    expect(redactError(prismaLike).code).toBe("P2002");

    const numeric = Object.assign(new Error("socket hang up"), { code: 503 });
    expect(redactError(numeric).code).toBe("503");
  });

  it("handles strings, null and plain objects without throwing", () => {
    expect(redactError("boom demo@example.com")).toEqual({
      name: "Error",
      message: `boom ${REDACTED_EMAIL}`,
    });
    expect(redactError(null)).toEqual({ name: "Error", message: "Unknown error" });
    expect(redactError(undefined)).toEqual({
      name: "Error",
      message: "Unknown error",
    });
    expect(
      redactError({ name: "CustomError", message: "failed", code: "E_FAIL" }),
    ).toEqual({ name: "CustomError", message: "failed", code: "E_FAIL" });
  });
});

describe("redactValue", () => {
  it("passes through primitives and redacts strings", () => {
    expect(redactValue(42)).toBe(42);
    expect(redactValue(true)).toBe(true);
    expect(redactValue(null)).toBeNull();
    expect(redactValue(undefined)).toBeUndefined();
    expect(redactValue("demo@example.com")).toBe(REDACTED_EMAIL);
    expect(redactValue(BigInt(123))).toBe("123");
  });

  it("converts dates to ISO strings", () => {
    expect(redactValue(new Date("2026-12-13T00:00:00.000Z"))).toBe(
      "2026-12-13T00:00:00.000Z",
    );
  });

  it("redacts nested errors instead of serializing them raw", () => {
    const value = redactValue({
      error: new Error("delivery failed for demo@example.com"),
    }) as Record<string, unknown>;

    expect(value.error).toEqual({
      name: "Error",
      message: `delivery failed for ${REDACTED_EMAIL}`,
    });
  });

  it("redacts headers by name and by value", () => {
    const headers = new Headers({
      Authorization: "Bearer abc123",
      "X-Api-Key": "raw-key",
      "Content-Type": "application/json",
      "X-Debug-Email": "demo@example.com",
    });

    const value = redactValue(headers) as Record<string, unknown>;
    expect(value.authorization).toBe(REDACTED);
    expect(value["x-api-key"]).toBe(REDACTED);
    expect(value["content-type"]).toBe("application/json");
    expect(value["x-debug-email"]).toBe(REDACTED);
  });

  it("redacts URL values", () => {
    const url = new URL("https://example.com/invite/abcd1234efgh?token=xyz");
    expect(redactValue(url)).toBe(
      `https://example.com/invite/[REDACTED]?token=${REDACTED}`,
    );
  });

  it("walks arrays, maps and sets", () => {
    expect(redactValue(["ok", "demo@example.com"])).toEqual([
      "ok",
      REDACTED_EMAIL,
    ]);

    expect(
      redactValue(
        new Map<unknown, unknown>([
          ["password", "hunter2"],
          ["safe", "ok"],
        ]),
      ),
    ).toEqual({ password: REDACTED, safe: "ok" });

    expect(redactValue(new Set(["ok", "demo@example.com"]))).toEqual([
      "ok",
      REDACTED_EMAIL,
    ]);
  });

  it("replaces sensitive keys without recursing into them", () => {
    const value = redactValue({
      password: { hint: "nested-secret" },
      user: { id: "u1", email: "demo@example.com" },
      message: "contact demo@example.com",
    }) as Record<string, unknown>;

    expect(value.password).toBe(REDACTED);
    expect(value.user).toEqual({ id: "u1", email: REDACTED });
    expect(value.message).toBe(`contact ${REDACTED_EMAIL}`);
    expect(JSON.stringify(value)).not.toContain("nested-secret");
  });

  it("marks circular references instead of recursing forever", () => {
    const node: Record<string, unknown> = { name: "root" };
    node.self = node;

    expect(redactValue(node)).toEqual({ name: "root", self: "[CIRCULAR]" });
  });

  it("honours maxDepth and the default cap", () => {
    expect(redactValue({ a: { b: "c" } }, { maxDepth: 1 })).toEqual({
      a: { b: "[MAX_DEPTH]" },
    });

    let chain: Record<string, unknown> = { leaf: "value" };
    for (let index = 0; index < 12; index += 1) {
      chain = { nested: chain };
    }
    expect(JSON.stringify(redactValue(chain))).toContain("[MAX_DEPTH]");
  });

  it("does not mutate the input value", () => {
    const original = { email: "demo@example.com" };
    redactValue(original);
    expect(original.email).toBe("demo@example.com");
  });

  it("redacts raw binary buffers and typed arrays instead of dumping key bytes", () => {
    const rawKey = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
    const typed = new Uint8Array([9, 10, 11, 12]);
    const value = redactValue({
      data: rawKey,
      bytes: typed,
      ab: typed.buffer,
    }) as Record<string, unknown>;

    expect(value.data).toBe(REDACTED);
    expect(value.bytes).toBe(REDACTED);
    expect(value.ab).toBe(REDACTED);
  });

  it("redacts PeriodDay date/day/sessionId and handles __proto__ keys without prototype mutation", () => {
    const payload = JSON.parse(
      '{"date":"2026-11-01","day":"2026-11-02","sessionId":"sess-1","__proto__":{"polluted":true}}',
    ) as Record<string, unknown>;
    const value = redactValue(payload) as Record<string, unknown>;

    expect(value.date).toBe(REDACTED);
    expect(value.day).toBe(REDACTED);
    expect(value.sessionId).toBe(REDACTED);
    expect(Object.prototype.hasOwnProperty.call(value, "__proto__")).toBe(true);
    expect((value as { polluted?: unknown }).polluted).toBeUndefined();
  });
});

describe("redactEvent", () => {
  it("deep-redacts a Sentry-style event and keeps safe keys", () => {
    const event = {
      level: "error",
      message: "Upload failed for demo@example.com",
      transaction: "/api/periods?token=abc123",
      extra: { token: "abc-123", count: 3, note: "private note" },
      exception: { values: [{ type: "Error", value: "boom" }] },
    };

    const redacted = redactEvent(event);
    expect(redacted.level).toBe("error");
    expect(redacted.message).toBe(`Upload failed for ${REDACTED_EMAIL}`);
    expect(redacted.transaction).toBe(`/api/periods?token=${REDACTED}`);
    expect(redacted.extra).toEqual({
      token: REDACTED,
      count: 3,
      note: REDACTED,
    });
    expect(redacted.exception).toEqual({
      values: [{ type: "Error", value: "boom" }],
    });
  });

  it("handles circular events", () => {
    const event: Record<string, unknown> = { message: "boom" };
    event.self = event;

    expect(redactEvent(event)).toEqual({ message: "boom", self: "[CIRCULAR]" });
  });
});

describe("formatLogEntry", () => {
  it("emits compact single-line JSON with safe metadata", () => {
    const line = formatLogEntry("info", "period.created", {
      userId: "u1",
      count: 2,
    });

    expect(line).not.toContain("\n");
    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual([
      "count",
      "event",
      "level",
      "timestamp",
      "userId",
    ]);
    expect(parsed.level).toBe("info");
    expect(parsed.event).toBe("period.created");
    expect(parsed.count).toBe(2);
    expect(parsed.userId).toBe("u1");
    expect(Number.isNaN(Date.parse(String(parsed.timestamp)))).toBe(false);
  });

  it("redacts the event name and sensitive metadata", () => {
    const line = formatLogEntry(
      "warn",
      "invite opened https://owncycle.brandondam.dev/invite/abc12345xyz",
      { email: "demo@example.com", password: "hunter2", note: "private" },
    );

    const parsed = JSON.parse(line) as Record<string, unknown>;
    expect(parsed.event).toBe(
      "invite opened https://owncycle.brandondam.dev/invite/[REDACTED]",
    );
    expect(parsed.event).not.toContain("abc12345xyz");
    expect(parsed.email).toBe(REDACTED);
    expect(parsed.password).toBe(REDACTED);
    expect(parsed.note).toBe(REDACTED);
  });

  it("keeps metadata optional", () => {
    const parsed = JSON.parse(formatLogEntry("info", "health.ok")) as Record<
      string,
      unknown
    >;
    expect(Object.keys(parsed).sort()).toEqual(["event", "level", "timestamp"]);
  });

  it("never lets metadata spoof level, event, or timestamp", () => {
    const parsed = JSON.parse(
      formatLogEntry("error", "auth.failed", {
        level: "info",
        event: "spoofed",
        timestamp: "1999-01-01T00:00:00.000Z",
        statusCode: 401,
      }),
    ) as Record<string, unknown>;

    expect(parsed.level).toBe("error");
    expect(parsed.event).toBe("auth.failed");
    expect(parsed.timestamp).not.toBe("1999-01-01T00:00:00.000Z");
    expect(parsed.statusCode).toBe(401);
  });
});

describe("logger", () => {
  it("writes info lines through console.info", () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => {});
    logger.info("push.sent", { userId: "u1", token: "secret-token" });

    expect(spy).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(String(spy.mock.calls[0]?.[0])) as Record<
      string,
      unknown
    >;
    expect(parsed.level).toBe("info");
    expect(parsed.event).toBe("push.sent");
    expect(parsed.userId).toBe("u1");
    expect(parsed.token).toBe(REDACTED);
  });

  it("writes warn lines through console.warn", () => {
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    logger.warn("rate_limit.hit", { statusCode: 429, count: 3 });

    expect(spy).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(String(spy.mock.calls[0]?.[0])) as Record<
      string,
      unknown
    >;
    expect(parsed.level).toBe("warn");
    expect(parsed.statusCode).toBe(429);
    expect(parsed.count).toBe(3);
  });

  it("writes error lines through console.error with redacted errors", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    logger.error("invite.accept.failed", {
      error: new Error("failed for demo@example.com\nsecond line"),
      statusCode: 500,
    });

    expect(spy).toHaveBeenCalledTimes(1);
    const raw = String(spy.mock.calls[0]?.[0]);
    expect(raw).not.toContain("\n");
    expect(raw).not.toContain("demo@example.com");

    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(parsed.level).toBe("error");
    expect(parsed.statusCode).toBe(500);
    expect(parsed.error).toEqual({
      name: "Error",
      message: `failed for ${REDACTED_EMAIL}\nsecond line`,
    });
  });
});

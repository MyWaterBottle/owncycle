import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import {
  createBetterAuthRateLimitStorage,
  enforceRateLimit,
  hashRateLimitKey,
  normalizeClientIp,
  RATE_LIMITS,
  resolveClientIp,
  type RateLimitDecision,
  type RateLimitStore,
} from "@/lib/rate-limit";

function headersFrom(init: Record<string, string>): Headers {
  return new Headers(init);
}

function allowedDecision(remaining = 5): RateLimitDecision {
  return { allowed: true, remaining, retryAfterSeconds: null };
}

function deniedDecision(retryAfterSeconds: number | null = 42): RateLimitDecision {
  return { allowed: false, remaining: 0, retryAfterSeconds };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("normalizeClientIp", () => {
  it("returns plain IPv4 unchanged and trims padding", () => {
    expect(normalizeClientIp("1.2.3.4")).toBe("1.2.3.4");
    expect(normalizeClientIp("  203.0.113.7  ")).toBe("203.0.113.7");
  });

  it("strips the IPv4-mapped IPv6 prefix in either case", () => {
    expect(normalizeClientIp("::ffff:1.2.3.4")).toBe("1.2.3.4");
    expect(normalizeClientIp("::FFFF:203.0.113.7")).toBe("203.0.113.7");
  });

  it("collapses a full IPv6 address to its lowercase /64 prefix", () => {
    expect(
      normalizeClientIp("2001:0DB8:0001:0002:0003:0004:0005:0006"),
    ).toBe("2001:db8:1:2::/64");
  });

  it("expands :: with the correct number of zero groups", () => {
    expect(normalizeClientIp("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(normalizeClientIp("::1")).toBe("0:0:0:0::/64");
    expect(normalizeClientIp("abcd::")).toBe("abcd:0:0:0::/64");
  });

  it("maps every address in the same /64 to one bucket key", () => {
    const first = normalizeClientIp("2001:db8:aaaa:bbbb:1111::1");
    const second = normalizeClientIp("2001:db8:aaaa:bbbb:2222:3333:4444:5555");
    const other = normalizeClientIp("2001:db8:aaaa:cccc::1");

    expect(first).toBe(second);
    expect(first).not.toBe(other);
  });

  it("returns unknown for anything that is not an IP", () => {
    expect(normalizeClientIp("")).toBe("unknown");
    expect(normalizeClientIp("   ")).toBe("unknown");
    expect(normalizeClientIp("not-an-ip")).toBe("unknown");
    expect(normalizeClientIp("999.1.1.1")).toBe("unknown");
    expect(normalizeClientIp("1.2.3.4.5")).toBe("unknown");
    expect(normalizeClientIp("::ffff:notanip")).toBe("unknown");
    expect(normalizeClientIp("2001:db8:::1")).toBe("unknown");
  });
});

describe("resolveClientIp", () => {
  it("prefers Vercel's header and ignores a spoofed x-forwarded-for", () => {
    const headers = headersFrom({
      "x-vercel-forwarded-for": "1.2.3.4",
      "x-forwarded-for": "9.9.9.9",
    });

    expect(resolveClientIp(headers, { VERCEL: "1" })).toBe("1.2.3.4");
  });

  it("returns unknown on Vercel when only the spoofable header is present", () => {
    const headers = headersFrom({ "x-forwarded-for": "9.9.9.9" });

    expect(resolveClientIp(headers, { VERCEL: "1" })).toBe("unknown");
    expect(resolveClientIp(headers, { VERCEL_ENV: "production" })).toBe(
      "unknown",
    );
  });

  it("falls back to x-real-ip on Vercel", () => {
    const headers = headersFrom({
      "x-real-ip": "203.0.113.9",
      "x-forwarded-for": "9.9.9.9",
    });

    expect(resolveClientIp(headers, { VERCEL: "1" })).toBe("203.0.113.9");
  });

  it("takes the leftmost valid entry and skips junk", () => {
    const headers = headersFrom({
      "x-vercel-forwarded-for": "junk, 198.51.100.4, 10.0.0.1",
    });

    expect(resolveClientIp(headers, { VERCEL: "1" })).toBe("198.51.100.4");
  });

  it("uses x-forwarded-for outside Vercel", () => {
    const headers = headersFrom({ "x-forwarded-for": "5.6.7.8, 10.0.0.1" });

    expect(resolveClientIp(headers, {})).toBe("5.6.7.8");
  });

  it("ignores spoofed x-vercel-forwarded-for outside Vercel", () => {
    const headers = headersFrom({
      "x-vercel-forwarded-for": "9.9.9.9",
      "x-real-ip": "8.8.8.8",
    });

    expect(resolveClientIp(headers, {})).toBe("unknown");
  });

  it("defaults to unknown outside Vercel with no headers", () => {
    expect(resolveClientIp(headersFrom({}), {})).toBe("unknown");
  });

  it("normalizes the resolved address", () => {
    const headers = headersFrom({
      "x-vercel-forwarded-for": "2001:db8:1:2:aaaa:bbbb:cccc:dddd",
    });

    expect(resolveClientIp(headers, { VERCEL: "1" })).toBe("2001:db8:1:2::/64");
  });
});

describe("hashRateLimitKey", () => {
  it("is a deterministic 64 character HMAC digest", () => {
    const first = hashRateLimitKey("api:test", "203.0.113.7");
    const second = hashRateLimitKey("api:test", "203.0.113.7");

    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(first).not.toContain("203.0.113.7");
  });

  it("separates scopes and identifiers", () => {
    const base = hashRateLimitKey("api:test", "user-1");

    expect(hashRateLimitKey("api:other", "user-1")).not.toBe(base);
    expect(hashRateLimitKey("api:test", "user-2")).not.toBe(base);
    // A "\0" separator stops scope+identifier collisions like ("a:b", "c") vs ("a", "b:c").
    expect(hashRateLimitKey("a:b", "c")).not.toBe(hashRateLimitKey("a", "b:c"));
  });

  it("fails closed in production without BETTER_AUTH_SECRET", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("BETTER_AUTH_SECRET", "");

    expect(() => hashRateLimitKey("api:test", "203.0.113.7")).toThrow(
      /BETTER_AUTH_SECRET/,
    );
  });

  it("uses a dev-only key outside production", () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("BETTER_AUTH_SECRET", "");

    expect(hashRateLimitKey("api:test", "203.0.113.7")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("changes when the secret changes", () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "first-secret");
    const first = hashRateLimitKey("api:test", "user-1");

    vi.stubEnv("BETTER_AUTH_SECRET", "second-secret");
    const second = hashRateLimitKey("api:test", "user-1");

    expect(first).not.toBe(second);
  });
});

describe("enforceRateLimit", () => {
  const scope = "api:test";
  const identifier = "user-123:203.0.113.7";

  let consume: Mock<RateLimitStore["consume"]>;
  let store: RateLimitStore;

  beforeEach(() => {
    consume = vi.fn<RateLimitStore["consume"]>();
    store = { consume };
  });

  it("consumes a hashed key and allows under the limit", async () => {
    consume.mockResolvedValueOnce(allowedDecision(3));

    const outcome = await enforceRateLimit({
      scope,
      identifier,
      windowSeconds: 60,
      max: 5,
      store,
    });

    expect(outcome).toEqual({ ok: true });
    expect(consume).toHaveBeenCalledWith(
      hashRateLimitKey(scope, identifier),
      { windowSeconds: 60, max: 5 },
      undefined,
    );
    expect(consume.mock.calls[0][0]).not.toContain(identifier);
  });

  it("returns 429 with retry-after and no-store when denied", async () => {
    consume.mockResolvedValueOnce(deniedDecision(42));

    const outcome = await enforceRateLimit({
      scope,
      identifier,
      windowSeconds: 60,
      max: 5,
      store,
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error("expected a denial");

    expect(outcome.response.status).toBe(429);
    expect(outcome.response.headers.get("Retry-After")).toBe("42");
    expect(outcome.response.headers.get("Cache-Control")).toBe("no-store");
    expect(await outcome.response.json()).toEqual({
      error: "Too many requests. Please try again later.",
    });
  });

  it("falls back to the window length when retry-after is null", async () => {
    consume.mockResolvedValueOnce(deniedDecision(null));

    const outcome = await enforceRateLimit({
      scope,
      identifier,
      windowSeconds: 900,
      max: 5,
      store,
    });

    if (outcome.ok) throw new Error("expected a denial");
    expect(outcome.response.headers.get("Retry-After")).toBe("900");
  });

  it("logs the bucket scope only, never the identifier", async () => {
    consume.mockResolvedValueOnce(deniedDecision(30));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await enforceRateLimit({
      scope,
      identifier,
      windowSeconds: 60,
      max: 5,
      store,
    });

    expect(warn).toHaveBeenCalledTimes(1);
    const logged = String(warn.mock.calls[0][0]);
    const entry = JSON.parse(logged) as Record<string, unknown>;

    expect(entry.event).toBe("rate_limit.exceeded");
    expect(entry.level).toBe("warn");
    expect(entry.bucketScope).toBe(scope);
    expect(entry.retryAfterSeconds).toBe(30);
    expect(logged).not.toContain("203.0.113.7");
    expect(logged).not.toContain("user-123");
  });

  it("propagates store failures instead of silently allowing", async () => {
    consume.mockRejectedValueOnce(new Error("database down"));

    await expect(
      enforceRateLimit({
        scope,
        identifier,
        windowSeconds: 60,
        max: 5,
        store,
      }),
    ).rejects.toThrow("database down");
  });
});

describe("createBetterAuthRateLimitStorage", () => {
  it("hashes the raw Better Auth key and maps the decision", async () => {
    const consume = vi.fn().mockResolvedValueOnce(deniedDecision(12));
    const storage = createBetterAuthRateLimitStorage({ consume });

    const result = await storage.consume("127.0.0.1|/sign-in/email", {
      window: 60,
      max: 10,
    });

    expect(result).toEqual({ allowed: false, retryAfter: 12 });
    expect(consume).toHaveBeenCalledWith(
      hashRateLimitKey("better-auth", "127.0.0.1|/sign-in/email"),
      { windowSeconds: 60, max: 10 },
    );
    expect(consume.mock.calls[0][0]).not.toContain("127.0.0.1");
  });

  it("clamps fractional or zero rules to at least one", async () => {
    const consume = vi.fn().mockResolvedValueOnce(allowedDecision());
    const storage = createBetterAuthRateLimitStorage({ consume });

    await storage.consume("key", { window: 0.4, max: 0 });

    expect(consume).toHaveBeenCalledWith(expect.any(String), {
      windowSeconds: 1,
      max: 1,
    });
  });

  it("returns null retryAfter when allowed", async () => {
    const consume = vi.fn().mockResolvedValueOnce(allowedDecision());
    const storage = createBetterAuthRateLimitStorage({ consume });

    await expect(
      storage.consume("key", { window: 60, max: 10 }),
    ).resolves.toEqual({ allowed: true, retryAfter: null });
  });
});

describe("RATE_LIMITS presets", () => {
  it("keep the documented scopes and windows", () => {
    expect(RATE_LIMITS.INVITE_CREATE).toEqual({
      scope: "api:invites:create",
      windowSeconds: 900,
      max: 20,
    });
    expect(RATE_LIMITS.INVITE_ACCEPT).toEqual({
      scope: "api:invites:accept",
      windowSeconds: 300,
      max: 15,
    });
    expect(RATE_LIMITS.ACCOUNT_DELETE).toEqual({
      scope: "api:account:delete",
      windowSeconds: 900,
      max: 5,
    });
    expect(RATE_LIMITS.REMINDERS_TEST).toEqual({
      scope: "api:reminders:test",
      windowSeconds: 300,
      max: 5,
    });
    expect(RATE_LIMITS.REMINDERS_SUBSCRIBE).toEqual({
      scope: "api:reminders:subscribe",
      windowSeconds: 900,
      max: 20,
    });
    expect(RATE_LIMITS.PERIOD_CREATE).toEqual({
      scope: "api:periods:create",
      windowSeconds: 300,
      max: 60,
    });
  });
});

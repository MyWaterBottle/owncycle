import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import type { PrismaClient } from "@prisma/client";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { logger } from "@/lib/logger";

export interface RateLimitRule {
  windowSeconds: number;
  max: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number | null;
}

export interface RateLimitStore {
  consume(
    bucketKey: string,
    rule: RateLimitRule,
    now?: Date,
  ): Promise<RateLimitDecision>;
}

export interface RateLimitPreset {
  scope: string;
  windowSeconds: number;
  max: number;
}

export interface EnforceRateLimitOptions extends RateLimitPreset {
  identifier: string;
  store?: RateLimitStore;
  now?: Date;
}

export type RateLimitOutcome =
  | { ok: true }
  | { ok: false; response: NextResponse };

const UNKNOWN_IP = "unknown";
const DEV_ONLY_HMAC_KEY = "dev-only-rate-limit-hmac-key";

function parseIpv6Groups(address: string): number[] | null {
  let normalized = address.toLowerCase();

  if (normalized.includes(".")) {
    const lastColon = normalized.lastIndexOf(":");
    if (lastColon === -1) return null;
    const embedded = normalized.slice(lastColon + 1);
    if (isIP(embedded) !== 4) return null;
    const octets = embedded.split(".").map((part) => Number.parseInt(part, 10));
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const [headPart, tailPart, ...rest] = normalized.split("::");
  if (rest.length > 0) return null;

  const head = headPart.length > 0 ? headPart.split(":") : [];
  const hasGap = tailPart !== undefined;
  const tail = hasGap && tailPart.length > 0 ? tailPart.split(":") : [];

  if (!hasGap && head.length !== 8) return null;
  if (hasGap && head.length + tail.length > 8) return null;

  const fill = hasGap ? 8 - head.length - tail.length : 0;
  const groups = [
    ...head,
    ...Array.from({ length: fill }, () => "0"),
    ...tail,
  ];
  if (groups.length !== 8) return null;

  return groups.map((group) => Number.parseInt(group, 16));
}

function pickFirstValidIp(headerValue: string | null): string | null {
  if (!headerValue) return null;
  for (const candidate of headerValue.split(",")) {
    const trimmed = candidate.trim();
    if (trimmed.length > 0 && isIP(trimmed) !== 0) return trimmed;
  }
  return null;
}

/**
 * Collapses IPv6 to its /64 prefix so rotating the low 64 bits cannot mint a
 * fresh bucket per request. All IPv4-mapped IPv6 forms (dotted, hex-mapped, or
 * fully expanded) resolve to their canonical IPv4 string.
 */
export function normalizeClientIp(rawIp: string): string {
  const trimmed = rawIp.trim();
  if (trimmed.length === 0) return UNKNOWN_IP;

  const version = isIP(trimmed);
  if (version === 4) return trimmed;
  if (version !== 6) return UNKNOWN_IP;

  const groups = parseIpv6Groups(trimmed);
  if (!groups) return UNKNOWN_IP;

  // Catch all IPv4-mapped IPv6 forms (::ffff:192.0.2.1, ::ffff:c000:201,
  // 0:0:0:0:0:ffff:192.0.2.1) so they resolve to the same IPv4 bucket.
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff
  ) {
    const a = (groups[6] >> 8) & 0xff;
    const b = groups[6] & 0xff;
    const c = (groups[7] >> 8) & 0xff;
    const d = groups[7] & 0xff;
    return `${a}.${b}.${c}.${d}`;
  }

  const prefix = groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(":");
  return `${prefix}::/64`;
}

/**
 * Only honour Vercel's platform-set headers when actually running on Vercel;
 * off-Vercel a client can forge `x-vercel-forwarded-for` directly.
 */
export function resolveClientIp(
  headers: Headers,
  env: { VERCEL?: string; VERCEL_ENV?: string } = {
    VERCEL: process.env.VERCEL,
    VERCEL_ENV: process.env.VERCEL_ENV,
  },
): string {
  const onVercel = Boolean(env.VERCEL || env.VERCEL_ENV);

  if (onVercel) {
    const vercelForwarded = pickFirstValidIp(
      headers.get("x-vercel-forwarded-for"),
    );
    if (vercelForwarded) return normalizeClientIp(vercelForwarded);

    const realIp = pickFirstValidIp(headers.get("x-real-ip"));
    if (realIp) return normalizeClientIp(realIp);

    return UNKNOWN_IP;
  }

  const forwarded = pickFirstValidIp(headers.get("x-forwarded-for"));
  if (forwarded) return normalizeClientIp(forwarded);

  return UNKNOWN_IP;
}

/**
 * Buckets are keyed by an HMAC digest so raw IPs, emails, and user ids can
 * never be read back out of the `RateLimitBucket` table.
 */
export function hashRateLimitKey(scope: string, identifier: string): string {
  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  if (!secret) {
    // Fail closed: a missing key in production must not silently weaken the buckets.
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "BETTER_AUTH_SECRET is required to key rate limits in production",
      );
    }
    return createHmac("sha256", DEV_ONLY_HMAC_KEY)
      .update(`${scope}\0${identifier}`)
      .digest("hex");
  }
  return createHmac("sha256", secret)
    .update(`${scope}\0${identifier}`)
    .digest("hex");
}

function assertValidRule(rule: RateLimitRule): void {
  if (!Number.isInteger(rule.windowSeconds) || rule.windowSeconds < 1) {
    throw new RangeError("Rate limit windowSeconds must be a positive integer");
  }
  if (!Number.isInteger(rule.max) || rule.max < 1) {
    throw new RangeError("Rate limit max must be a positive integer");
  }
}

interface RateLimitRow {
  count: number;
  expiresAt: Date;
}

export class PostgresRateLimitStore implements RateLimitStore {
  private readonly client: PrismaClient;

  constructor(client: PrismaClient = db) {
    this.client = client;
  }

  /**
   * One atomic upsert serves the whole check-and-increment so two concurrent
   * lambdas can never both read a stale count (no TOCTOU window), and the
   * counter saturates at `max + 1` so a sustained flood cannot overflow it.
   */
  async consume(
    bucketKey: string,
    rule: RateLimitRule,
    now: Date = new Date(),
  ): Promise<RateLimitDecision> {
    assertValidRule(rule);

    const expiresAt = new Date(now.getTime() + rule.windowSeconds * 1000);
    const cap = rule.max + 1;

    const rows = await this.client.$queryRaw<RateLimitRow[]>`
      INSERT INTO "RateLimitBucket" ("key", "count", "windowStart", "expiresAt")
      VALUES (${bucketKey}, 1, ${now}, ${expiresAt})
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE
          WHEN "RateLimitBucket"."expiresAt" <= ${now} THEN 1
          ELSE LEAST("RateLimitBucket"."count" + 1, ${cap})
        END,
        "windowStart" = CASE
          WHEN "RateLimitBucket"."expiresAt" <= ${now} THEN ${now}
          ELSE "RateLimitBucket"."windowStart"
        END,
        "expiresAt" = CASE
          WHEN "RateLimitBucket"."expiresAt" <= ${now} THEN ${expiresAt}
          ELSE "RateLimitBucket"."expiresAt"
        END
      RETURNING "count", "expiresAt"
    `;

    const row = rows[0];
    if (!row) {
      throw new Error("Rate limit upsert returned no row");
    }

    // Coerce so a driver returning int4 as a different numeric type cannot
    // turn the comparison into a string/bigint mix.
    const count = Number(row.count);
    const expiresAtMs = row.expiresAt.getTime();

    const allowed = count <= rule.max;
    return {
      allowed,
      remaining: Math.max(0, rule.max - count),
      retryAfterSeconds: allowed
        ? null
        : Math.max(1, Math.ceil((expiresAtMs - now.getTime()) / 1000)),
    };
  }
}

export async function pruneExpiredRateLimitBuckets(
  now: Date = new Date(),
  client: PrismaClient = db,
): Promise<number> {
  const result = await client.rateLimitBucket.deleteMany({
    where: { expiresAt: { lte: now } },
  });
  return result.count;
}

export interface BetterAuthRateLimitDecision {
  allowed: boolean;
  retryAfter: number | null;
}

export function createBetterAuthRateLimitStorage(
  store: RateLimitStore = new PostgresRateLimitStore(),
): {
  consume(
    key: string,
    rule: { window: number; max: number },
  ): Promise<BetterAuthRateLimitDecision>;
} {
  return {
    async consume(key, rule) {
      const hashedKey = hashRateLimitKey("better-auth", key);
      const decision = await store.consume(hashedKey, {
        windowSeconds: Math.max(1, Math.floor(rule.window)),
        max: Math.max(1, Math.floor(rule.max)),
      });
      return {
        allowed: decision.allowed,
        retryAfter: decision.retryAfterSeconds,
      };
    },
  };
}

export const RATE_LIMITS = {
  INVITE_CREATE: {
    scope: "api:invites:create",
    windowSeconds: 900,
    max: 20,
  },
  INVITE_ACCEPT: {
    scope: "api:invites:accept",
    windowSeconds: 300,
    max: 15,
  },
  INVITE_ACCEPT_IP: {
    scope: "api:invites:accept:ip",
    windowSeconds: 300,
    max: 30,
  },
  ACCOUNT_DELETE: {
    scope: "api:account:delete",
    windowSeconds: 900,
    max: 5,
  },
  REMINDERS_TEST: {
    scope: "api:reminders:test",
    windowSeconds: 300,
    max: 5,
  },
  REMINDERS_SUBSCRIBE: {
    scope: "api:reminders:subscribe",
    windowSeconds: 900,
    max: 20,
  },
  PERIOD_CREATE: {
    scope: "api:periods:create",
    windowSeconds: 300,
    max: 60,
  },
  PARTNER_READ: {
    scope: "api:partner:read",
    windowSeconds: 300,
    max: 60,
  },
} as const satisfies Record<string, RateLimitPreset>;

export async function enforceRateLimit(
  options: EnforceRateLimitOptions,
): Promise<RateLimitOutcome> {
  const store = options.store ?? new PostgresRateLimitStore();
  const bucketKey = hashRateLimitKey(options.scope, options.identifier);
  const decision = await store.consume(
    bucketKey,
    { windowSeconds: options.windowSeconds, max: options.max },
    options.now,
  );

  if (decision.allowed) return { ok: true };

  // Scope only: identifiers are hashed and must never reach the logs.
  logger.warn("rate_limit.exceeded", {
    bucketScope: options.scope,
    retryAfterSeconds: decision.retryAfterSeconds,
  });

  return {
    ok: false,
    response: NextResponse.json(
      { error: "Too many requests. Please try again later." },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": String(
            decision.retryAfterSeconds ?? options.windowSeconds,
          ),
        },
      },
    ),
  };
}

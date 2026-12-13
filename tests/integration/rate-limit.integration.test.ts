import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import {
  hashRateLimitKey,
  PostgresRateLimitStore,
  pruneExpiredRateLimitBuckets,
} from "@/lib/rate-limit";

const store = new PostgresRateLimitStore(db);

beforeEach(async () => {
  await db.rateLimitBucket.deleteMany();
});

afterAll(async () => {
  await db.$disconnect();
});

describe("PostgresRateLimitStore", () => {
  it("allows exactly max requests and denies max + 1", async () => {
    const key = "integration:exact";
    const rule = { windowSeconds: 60, max: 3 };

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const decision = await store.consume(key, rule);
      expect(decision.allowed).toBe(true);
      expect(decision.remaining).toBe(3 - attempt);
      expect(decision.retryAfterSeconds).toBeNull();
    }

    const denied = await store.consume(key, rule);
    expect(denied.allowed).toBe(false);
    expect(denied.remaining).toBe(0);
    expect(denied.retryAfterSeconds).toBeGreaterThan(0);
    expect(denied.retryAfterSeconds).toBeLessThanOrEqual(60);
  });

  it("lets exactly max of a concurrent burst through", async () => {
    const key = "integration:burst";
    const rule = { windowSeconds: 60, max: 5 };

    const results = await Promise.all(
      Array.from({ length: 15 }, () => store.consume(key, rule)),
    );

    expect(results.filter((decision) => decision.allowed)).toHaveLength(5);
    expect(results.filter((decision) => !decision.allowed)).toHaveLength(10);

    // Saturation at max + 1 proves the increment is clamped, not unbounded.
    const row = await db.rateLimitBucket.findUnique({ where: { key } });
    expect(row?.count).toBe(6);
  });

  it("resets an expired window back to a count of one", async () => {
    const key = "integration:window";
    const rule = { windowSeconds: 60, max: 2 };
    const start = new Date("2026-12-13T09:00:00.000Z");

    await store.consume(key, rule, start);
    await store.consume(key, rule, start);

    const denied = await store.consume(key, rule, start);
    expect(denied.allowed).toBe(false);

    const afterWindow = new Date(start.getTime() + 61_000);
    const reset = await store.consume(key, rule, afterWindow);
    expect(reset.allowed).toBe(true);
    expect(reset.remaining).toBe(1);

    const row = await db.rateLimitBucket.findUnique({ where: { key } });
    expect(row?.count).toBe(1);
    expect(row?.windowStart.getTime()).toBe(afterWindow.getTime());
  });

  it("rejects a rule outside the supported range instead of writing a bad row", async () => {
    await expect(
      store.consume("integration:bad-rule", { windowSeconds: 0, max: 1 }),
    ).rejects.toThrow(RangeError);
    await expect(
      store.consume("integration:bad-rule", { windowSeconds: 60, max: 0 }),
    ).rejects.toThrow(RangeError);

    expect(await db.rateLimitBucket.count()).toBe(0);
  });

  it("prunes expired buckets and keeps active ones", async () => {
    const anHourAgo = new Date(Date.now() - 60 * 60 * 1000);

    await store.consume("integration:expired", { windowSeconds: 1, max: 5 }, anHourAgo);
    await store.consume("integration:active", { windowSeconds: 3600, max: 5 });

    const deleted = await pruneExpiredRateLimitBuckets(new Date(), db);

    expect(deleted).toBe(1);
    expect(
      await db.rateLimitBucket.findUnique({
        where: { key: "integration:expired" },
      }),
    ).toBeNull();
    expect(
      await db.rateLimitBucket.findUnique({
        where: { key: "integration:active" },
      }),
    ).not.toBeNull();
  });

  it("stores only the HMAC digest of an IP, never the address itself", async () => {
    const rawIp = "203.0.113.77";
    const key = hashRateLimitKey("api:test", rawIp);

    await store.consume(key, { windowSeconds: 60, max: 5 });

    const rows = await db.rateLimitBucket.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0].key).toBe(key);
    expect(rows[0].key).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0].key).not.toContain(rawIp);
    expect(JSON.stringify(rows)).not.toContain(rawIp);
  });
});

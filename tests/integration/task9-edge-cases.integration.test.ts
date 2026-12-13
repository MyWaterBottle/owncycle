import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const sessionMock = vi.hoisted(() => ({
  current: null as null | { id: string; email: string },
}));

vi.mock("@/lib/session", () => ({
  requireApiSession: async () => {
    if (!sessionMock.current) {
      return {
        ok: false as const,
        response: NextResponse.json(
          { error: "Unauthorized" },
          { status: 401, headers: { "Cache-Control": "no-store" } },
        ),
      };
    }
    return { ok: true as const, session: { user: sessionMock.current } };
  },
}));

import { db } from "@/lib/db";
import { POST as acceptInviteRoute } from "@/app/api/invites/accept/route";
import { verifyAuditChain } from "@/features/sharing/audit";
import {
  acceptInviteAsPartner,
  createInviteForUser,
} from "@/features/sharing/invites";
import {
  PartnerRelationshipNotFoundError,
  revokePartnerForOwner,
} from "@/features/sharing/partner";
import {
  AccountNotFoundError,
  AccountReauthError,
  deleteAccountForUser,
  getAccountAuthProfile,
} from "@/features/users/delete-account";
import {
  createBetterAuthRateLimitStorage,
  hashRateLimitKey,
  PostgresRateLimitStore,
  RATE_LIMITS,
} from "@/lib/rate-limit";

const PASSWORD = "synthetic-task9-password";
const rateLimitStore = new PostgresRateLimitStore(db);

let userCounter = 0;

async function createUser(label: string) {
  userCounter += 1;
  return db.user.create({
    data: {
      name: label,
      email: `task9-${Date.now()}-${userCounter}@example.test`,
      emailVerified: true,
    },
  });
}

async function createCredentialAccount(
  userId: string,
  password: string = PASSWORD,
): Promise<void> {
  await db.account.create({
    data: {
      userId,
      accountId: userId,
      providerId: "credential",
      password: await hashPassword(password),
    },
  });
}

async function createGoogleAccount(userId: string): Promise<void> {
  await db.account.create({
    data: {
      userId,
      accountId: `google-${randomUUID()}`,
      providerId: "google",
    },
  });
}

async function linkViewer(ownerId: string, viewerId: string) {
  const invite = await createInviteForUser(ownerId, {});
  return acceptInviteAsPartner(viewerId, invite.token);
}

function rejectionTexts(
  results: ReadonlyArray<PromiseSettledResult<unknown>>,
): string[] {
  return results
    .filter(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    )
    .map((result) =>
      result.reason instanceof Error
        ? `${result.reason.name}: ${result.reason.message}`
        : String(result.reason),
    );
}

function expectNoConcurrencyConflict(texts: readonly string[]): void {
  for (const text of texts) {
    expect(text).not.toMatch(/deadlock/i);
    expect(text).not.toMatch(/40P01/);
    expect(text).not.toMatch(/P2034/);
    expect(text).not.toMatch(/could not serialize access/i);
  }
}

function auditRows(ownerId: string) {
  return db.auditEvent.findMany({
    where: { ownerId },
    orderBy: { sequence: "asc" },
  });
}

beforeEach(async () => {
  await db.user.deleteMany();
  await db.verification.deleteMany();
  await db.rateLimitBucket.deleteMany();
  sessionMock.current = null;
});

afterAll(async () => {
  await db.$disconnect();
});

/* -------------------------------------------------------------------------- */
/* (a) simultaneous double-delete of the SAME user                          */
/* -------------------------------------------------------------------------- */

describe("(a) simultaneous double-delete of the same user", () => {
  it("lets exactly one delete win and the loser fail as AccountNotFoundError", async () => {
    const owner = await createUser("Owner");
    const viewer = await createUser("Viewer");
    await createCredentialAccount(viewer.id);
    const relationship = await linkViewer(owner.id, viewer.id);

    const results = await Promise.allSettled([
      deleteAccountForUser({
        userId: viewer.id,
        confirmation: "DELETE",
        password: PASSWORD,
      }),
      deleteAccountForUser({
        userId: viewer.id,
        confirmation: "DELETE",
        password: PASSWORD,
      }),
    ]);

    const fulfilled = results.filter(
      (
        result,
      ): result is PromiseFulfilledResult<{
        deleted: true;
        notifiedOwnerCount: number;
      }> => result.status === "fulfilled",
    );
    const rejected = results.filter(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(AccountNotFoundError);
    expect(fulfilled[0].value).toEqual({
      deleted: true,
      notifiedOwnerCount: 1,
    });
    expectNoConcurrencyConflict(rejectionTexts(results));

    expect(await db.user.count({ where: { id: viewer.id } })).toBe(0);
    expect(
      await db.partnerRelationship.count({ where: { id: relationship.id } }),
    ).toBe(0);

    const rows = await auditRows(owner.id);
    expect(rows.map((row) => row.action)).toEqual([
      "INVITE_ACCEPTED",
      "PARTNER_REVOKED",
    ]);
    expect(verifyAuditChain(rows).valid).toBe(true);
  });

  it("never writes a duplicate PARTNER_REVOKED even with five racing deletes", async () => {
    const owner = await createUser("Owner");
    const viewer = await createUser("Viewer");
    await createCredentialAccount(viewer.id);
    await linkViewer(owner.id, viewer.id);

    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        deleteAccountForUser({
          userId: viewer.id,
          confirmation: "DELETE",
          password: PASSWORD,
        }),
      ),
    );

    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    const rejections = results.filter(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    expect(rejections).toHaveLength(4);
    for (const rejection of rejections) {
      expect(rejection.reason).toBeInstanceOf(AccountNotFoundError);
    }
    expectNoConcurrencyConflict(rejectionTexts(results));

    const rows = await auditRows(owner.id);
    expect(rows.filter((row) => row.action === "PARTNER_REVOKED")).toHaveLength(
      1,
    );
    expect(verifyAuditChain(rows).valid).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/* (b) viewer delete racing an owner revoke                                 */
/* -------------------------------------------------------------------------- */

describe("(b) viewer account delete racing an owner revoke", () => {
  it("avoids deadlocks, keeps one PARTNER_REVOKED and a valid chain", async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const owner = await createUser(`Owner ${attempt}`);
      const viewer = await createUser(`Viewer ${attempt}`);
      await createCredentialAccount(viewer.id);
      const relationship = await linkViewer(owner.id, viewer.id);

      const results = await Promise.allSettled([
        deleteAccountForUser({
          userId: viewer.id,
          confirmation: "DELETE",
          password: PASSWORD,
        }),
        revokePartnerForOwner(owner.id, relationship.id),
      ]);

      expectNoConcurrencyConflict(rejectionTexts(results));

      // The delete must always win the account row; the revoke may legitimately
      // lose the relationship row first and report it as not-found.
      expect(results[0].status).toBe("fulfilled");
      if (results[1].status === "rejected") {
        expect(results[1].reason).toBeInstanceOf(
          PartnerRelationshipNotFoundError,
        );
      }

      expect(await db.user.count({ where: { id: viewer.id } })).toBe(0);
      expect(
        await db.partnerRelationship.count({ where: { id: relationship.id } }),
      ).toBe(0);

      const rows = await auditRows(owner.id);
      expect(rows.map((row) => row.action)).toEqual([
        "INVITE_ACCEPTED",
        "PARTNER_REVOKED",
      ]);
      expect(verifyAuditChain(rows).valid).toBe(true);
    }
  });
});

/* -------------------------------------------------------------------------- */
/* (c) viewer linked to an active and an already-revoked owner              */
/* -------------------------------------------------------------------------- */

describe("(c) viewer linked to one active and one revoked owner", () => {
  it("notifies only the still-active owner and leaves both chains valid", async () => {
    const activeOwner = await createUser("Active owner");
    const formerOwner = await createUser("Former owner");
    const viewer = await createUser("Viewer");
    await createCredentialAccount(viewer.id);

    const activeRelationship = await linkViewer(activeOwner.id, viewer.id);
    const revokedRelationship = await linkViewer(formerOwner.id, viewer.id);
    await revokePartnerForOwner(formerOwner.id, revokedRelationship.id);

    const formerBefore = await auditRows(formerOwner.id);
    expect(formerBefore.map((row) => row.action)).toEqual([
      "INVITE_ACCEPTED",
      "PARTNER_REVOKED",
    ]);
    expect(verifyAuditChain(formerBefore).valid).toBe(true);

    const result = await deleteAccountForUser({
      userId: viewer.id,
      confirmation: "DELETE",
      password: PASSWORD,
    });

    expect(result).toEqual({ deleted: true, notifiedOwnerCount: 1 });

    const activeRows = await auditRows(activeOwner.id);
    const activeRevokes = activeRows.filter(
      (row) => row.action === "PARTNER_REVOKED",
    );
    expect(activeRevokes).toHaveLength(1);
    expect(activeRevokes[0].relationshipId).toBe(activeRelationship.id);
    expect(activeRevokes[0].actorId).toBe(viewer.id);
    expect(verifyAuditChain(activeRows).valid).toBe(true);

    const formerAfter = await auditRows(formerOwner.id);
    expect(formerAfter.map((row) => [row.id, row.hash, row.action])).toEqual(
      formerBefore.map((row) => [row.id, row.hash, row.action]),
    );
    expect(verifyAuditChain(formerAfter).valid).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/* (d) hybrid OAuth + credential account re-authentication                  */
/* -------------------------------------------------------------------------- */

describe("(d) hybrid Google + credential account", () => {
  it("rejects email-only confirmation and accepts the real password", async () => {
    const user = await createUser("Hybrid account");
    await createGoogleAccount(user.id);
    await createCredentialAccount(user.id);

    expect(await getAccountAuthProfile(user.id)).toEqual({ hasPassword: true });

    await expect(
      deleteAccountForUser({
        userId: user.id,
        confirmation: "DELETE",
        email: user.email,
      }),
    ).rejects.toBeInstanceOf(AccountReauthError);

    await expect(
      deleteAccountForUser({
        userId: user.id,
        confirmation: "DELETE",
        email: user.email,
        password: "",
      }),
    ).rejects.toBeInstanceOf(AccountReauthError);

    await expect(
      deleteAccountForUser({
        userId: user.id,
        confirmation: "DELETE",
        password: "wrong-synthetic-password",
      }),
    ).rejects.toBeInstanceOf(AccountReauthError);

    expect(await db.user.count({ where: { id: user.id } })).toBe(1);
    expect(await db.account.count({ where: { userId: user.id } })).toBe(2);

    const result = await deleteAccountForUser({
      userId: user.id,
      confirmation: "DELETE",
      password: PASSWORD,
      email: user.email,
    });

    expect(result).toEqual({ deleted: true, notifiedOwnerCount: 0 });
    expect(await db.user.count({ where: { id: user.id } })).toBe(0);
    expect(await db.account.count({ where: { userId: user.id } })).toBe(0);
  });
});

/* -------------------------------------------------------------------------- */
/* (e) RateLimitBucket CHECK constraints                                    */
/* -------------------------------------------------------------------------- */

describe("(e) RateLimitBucket CHECK constraints", () => {
  const windowStart = new Date("2026-12-13T10:00:00.000Z");
  const later = new Date("2026-12-13T10:05:00.000Z");
  const earlier = new Date("2026-12-13T09:55:00.000Z");

  async function expectCheckViolation(
    constraint: string,
    insert: () => Promise<unknown>,
  ): Promise<void> {
    let caught: unknown = null;
    try {
      await insert();
    } catch (error) {
      caught = error;
    }

    expect(caught).not.toBeNull();
    const message = caught instanceof Error ? caught.message : String(caught);
    const code = String((caught as { code?: unknown } | null)?.code ?? "");
    expect(`${code} ${message}`).toContain(constraint);
    expect(message).toContain("23514");
  }

  it("rejects a zero or negative count with 23514", async () => {
    await expectCheckViolation("RateLimitBucket_count_positive", () =>
      db.$executeRaw`INSERT INTO "RateLimitBucket" ("key", "count", "windowStart", "expiresAt") VALUES (${"task9:check-zero"}, 0, ${windowStart}, ${later})`,
    );

    await expectCheckViolation("RateLimitBucket_count_positive", () =>
      db.$executeRaw`INSERT INTO "RateLimitBucket" ("key", "count", "windowStart", "expiresAt") VALUES (${"task9:check-negative"}, -3, ${windowStart}, ${later})`,
    );
  });

  it("rejects expiresAt at or before windowStart with 23514", async () => {
    await expectCheckViolation("RateLimitBucket_expires_after_start", () =>
      db.$executeRaw`INSERT INTO "RateLimitBucket" ("key", "count", "windowStart", "expiresAt") VALUES (${"task9:check-equal"}, 1, ${windowStart}, ${windowStart})`,
    );

    await expectCheckViolation("RateLimitBucket_expires_after_start", () =>
      db.$executeRaw`INSERT INTO "RateLimitBucket" ("key", "count", "windowStart", "expiresAt") VALUES (${"task9:check-inverted"}, 1, ${windowStart}, ${earlier})`,
    );
  });

  it("still accepts a well-formed bucket row", async () => {
    await db.$executeRaw`INSERT INTO "RateLimitBucket" ("key", "count", "windowStart", "expiresAt") VALUES (${"task9:check-valid"}, 1, ${windowStart}, ${later})`;

    const row = await db.rateLimitBucket.findUnique({
      where: { key: "task9:check-valid" },
    });
    expect(row?.count).toBe(1);
    expect(row?.windowStart.getTime()).toBe(windowStart.getTime());
    expect(row?.expiresAt.getTime()).toBe(later.getTime());
  });
});

/* -------------------------------------------------------------------------- */
/* (f) PostgresRateLimitStore concurrency                                   */
/* -------------------------------------------------------------------------- */

describe("(f) PostgresRateLimitStore concurrent consume", () => {
  it("allows exactly one of ten concurrent requests when max = 1", async () => {
    const key = "task9:burst-max-one";
    const rule = { windowSeconds: 60, max: 1 };

    const decisions = await Promise.all(
      Array.from({ length: 10 }, () => rateLimitStore.consume(key, rule)),
    );

    const allowed = decisions.filter((decision) => decision.allowed);
    const denied = decisions.filter((decision) => !decision.allowed);

    expect(allowed).toHaveLength(1);
    expect(denied).toHaveLength(9);
    expect(allowed[0].remaining).toBe(0);
    expect(allowed[0].retryAfterSeconds).toBeNull();
    for (const decision of denied) {
      expect(decision.remaining).toBe(0);
      expect(decision.retryAfterSeconds).toBeGreaterThan(0);
      expect(decision.retryAfterSeconds).toBeLessThanOrEqual(60);
    }

    // Saturation at max + 1 proves the counter is clamped, not unbounded.
    const row = await db.rateLimitBucket.findUnique({ where: { key } });
    expect(row?.count).toBe(2);
  });
});

/* -------------------------------------------------------------------------- */
/* (g) Better Auth storage on real Postgres                                 */
/* -------------------------------------------------------------------------- */

describe("(g) createBetterAuthRateLimitStorage on real Postgres", () => {
  it("enforces the exact window limit and stores no raw IP", async () => {
    const storage = createBetterAuthRateLimitStorage(rateLimitStore);
    const rawIp = "203.0.113.210";
    const betterAuthKey = `${rawIp}|/sign-in/email`;

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await expect(
        storage.consume(betterAuthKey, { window: 60, max: 3 }),
      ).resolves.toEqual({ allowed: true, retryAfter: null });
    }

    const denied = await storage.consume(betterAuthKey, { window: 60, max: 3 });
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfter).toBeGreaterThan(0);
    expect(denied.retryAfter).toBeLessThanOrEqual(60);

    const rows = await db.rateLimitBucket.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0].key).toBe(hashRateLimitKey("better-auth", betterAuthKey));
    expect(rows[0].key).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0].count).toBe(4);
    expect(JSON.stringify(rows)).not.toContain(rawIp);
    expect(JSON.stringify(rows)).not.toContain("sign-in");
  });
});

/* -------------------------------------------------------------------------- */
/* (h) /api/invites/accept rate limit vs IP rotation                        */
/* -------------------------------------------------------------------------- */

describe("(h) POST /api/invites/accept per-user limit under IP rotation", () => {
  it("still returns 429 at request 16 while the caller rotates 20 platform IPs", async () => {
    const prevVercel = process.env.VERCEL;
    process.env.VERCEL = "1";
    try {
      const user = await createUser("Rotating caller");
      sessionMock.current = { id: user.id, email: user.email };

      const statuses: number[] = [];
      for (let index = 0; index < 20; index += 1) {
        const response = await acceptInviteRoute(
          new Request("http://localhost/api/invites/accept", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              // Every request comes from a different platform-attested address.
              "x-vercel-forwarded-for": `198.51.100.${index + 1}`,
              // A spoofed header that must be ignored on the same request.
              "x-forwarded-for": "10.0.0.1",
            },
            body: JSON.stringify({ token: "a".repeat(43) }),
          }),
        );

        statuses.push(response.status);

        if (index === RATE_LIMITS.INVITE_ACCEPT.max) {
          expect(response.headers.get("Cache-Control")).toBe("no-store");
          expect(response.headers.get("Retry-After")).not.toBeNull();
          expect(await response.json()).toEqual({
            error: "Too many requests. Please try again later.",
          });
        }
      }

      // Requests 1..15 cleared both buckets and only failed the token lookup.
      expect(statuses.slice(0, RATE_LIMITS.INVITE_ACCEPT.max)).toEqual(
        Array.from({ length: RATE_LIMITS.INVITE_ACCEPT.max }, () => 400),
      );
      expect(statuses[RATE_LIMITS.INVITE_ACCEPT.max]).toBe(429);
      expect(statuses.slice(RATE_LIMITS.INVITE_ACCEPT.max + 1)).toEqual([
        429, 429, 429, 429,
      ]);

      const userBucketKey = hashRateLimitKey(
        RATE_LIMITS.INVITE_ACCEPT.scope,
        user.id,
      );
      const userBucket = await db.rateLimitBucket.findUnique({
        where: { key: userBucketKey },
      });
      expect(userBucket?.count).toBe(RATE_LIMITS.INVITE_ACCEPT.max + 1);

      // One bucket per rotated IP, each still at one hit: rotating addresses
      // bought the caller nothing.
      const ipBuckets = await db.rateLimitBucket.findMany({
        where: { key: { not: userBucketKey } },
      });
      expect(ipBuckets).toHaveLength(RATE_LIMITS.INVITE_ACCEPT.max);
      expect(ipBuckets.every((bucket) => bucket.count === 1)).toBe(true);
      expect(JSON.stringify(ipBuckets)).not.toContain("198.51.100.");
      expect(JSON.stringify(ipBuckets)).not.toContain("10.0.0.1");
    } finally {
      if (prevVercel === undefined) {
        delete process.env.VERCEL;
      } else {
        process.env.VERCEL = prevVercel;
      }
    }
  });
});

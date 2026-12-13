import { createHash, randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import {
  appendAuditEventTx,
  getAuditLogForOwner,
  verifyAuditChain,
} from "@/features/sharing/audit";
import {
  acceptInviteAsPartner,
  createInviteForUser,
} from "@/features/sharing/invites";
import {
  AccountReauthError,
  deleteAccountForUser,
} from "@/features/users/delete-account";

const PASSWORD = "synthetic-test-password";
const FUTURE = new Date("2030-01-01T00:00:00.000Z");

let userCounter = 0;

async function createUser(label: string, email?: string) {
  userCounter += 1;
  return db.user.create({
    data: {
      name: label,
      email: email ?? `delete-${Date.now()}-${userCounter}@example.com`,
      emailVerified: true,
    },
  });
}

async function createCredentialAccount(userId: string, password: string) {
  await db.account.create({
    data: {
      userId,
      accountId: userId,
      providerId: "credential",
      password: await hashPassword(password),
    },
  });
}

async function createPeriod(userId: string): Promise<string> {
  const period = await db.period.create({
    data: {
      userId,
      startDate: new Date("2026-11-01T00:00:00.000Z"),
      endDate: null,
      privateNoteEncrypted: "synthetic-ciphertext-placeholder",
      days: {
        create: [
          {
            date: new Date("2026-11-02T00:00:00.000Z"),
            flowLevel: "LIGHT",
          },
        ],
      },
    },
    select: { id: true },
  });
  return period.id;
}

interface SeedOptions {
  ownedRelationship?: boolean;
}

/** One synthetic user with exactly one row in every table the cascade must wipe. */
async function seedFullData(
  user: { id: string; email: string },
  options: SeedOptions = {},
): Promise<void> {
  await createCredentialAccount(user.id, PASSWORD);

  await db.session.create({
    data: {
      userId: user.id,
      token: `session-${randomUUID()}`,
      expiresAt: FUTURE,
    },
  });

  // One row matched by `identifier`, one matched by `value`: the delete must
  // clear both columns or the token can outlive the account.
  await db.verification.create({
    data: { identifier: user.email, value: "token-a", expiresAt: FUTURE },
  });
  await db.verification.create({
    data: { identifier: "token-b", value: user.email, expiresAt: FUTURE },
  });

  await createPeriod(user.id);

  await db.userEncryptionKey.create({
    data: {
      userId: user.id,
      wrappedDek: "synthetic-wrapped-dek",
      kekVersion: "v1",
    },
  });

  await db.partnerInvitation.create({
    data: {
      ownerId: user.id,
      tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
      expiresAt: FUTURE,
    },
  });

  if (options.ownedRelationship !== false) {
    const other = await createUser("Other account");
    const relationship = await db.partnerRelationship.create({
      data: { ownerId: user.id, partnerId: other.id },
      select: { id: true },
    });
    await db.sharingPreferences.create({
      data: { relationshipId: relationship.id, shareCycleTiming: true },
    });

    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${user.id} FOR NO KEY UPDATE`;
      await appendAuditEventTx(tx, {
        ownerId: user.id,
        actorId: user.id,
        relationshipId: relationship.id,
        action: "INVITE_ACCEPTED",
        now: new Date("2026-12-01T00:00:00.000Z"),
      });
    });
  }

  await db.reminderPreferences.create({
    data: { userId: user.id, enabled: true },
  });

  await db.pushSubscription.create({
    data: {
      userId: user.id,
      endpoint: `https://push.example.com/${randomUUID()}`,
      p256dh: "synthetic-p256dh",
      auth: "synthetic-auth",
    },
  });
}

async function countUserData(userId: string, email: string) {
  const [
    users,
    sessions,
    accounts,
    periods,
    periodDays,
    encryptionKeys,
    verifications,
    invitations,
    relationships,
    preferences,
    auditEvents,
    reminders,
    pushSubscriptions,
  ] = await Promise.all([
    db.user.count({ where: { id: userId } }),
    db.session.count({ where: { userId } }),
    db.account.count({ where: { userId } }),
    db.period.count({ where: { userId } }),
    db.periodDay.count({ where: { period: { userId } } }),
    db.userEncryptionKey.count({ where: { userId } }),
    db.verification.count({
      where: { OR: [{ identifier: email }, { value: email }] },
    }),
    db.partnerInvitation.count({ where: { ownerId: userId } }),
    db.partnerRelationship.count({
      where: { OR: [{ ownerId: userId }, { partnerId: userId }] },
    }),
    db.sharingPreferences.count({
      where: { relationship: { ownerId: userId } },
    }),
    db.auditEvent.count({ where: { ownerId: userId } }),
    db.reminderPreferences.count({ where: { userId } }),
    db.pushSubscription.count({ where: { userId } }),
  ]);

  return {
    users,
    sessions,
    accounts,
    periods,
    periodDays,
    encryptionKeys,
    verifications,
    invitations,
    relationships,
    preferences,
    auditEvents,
    reminders,
    pushSubscriptions,
  };
}

beforeEach(async () => {
  await db.user.deleteMany();
  await db.verification.deleteMany();
});

afterAll(async () => {
  await db.$disconnect();
});

describe("deleteAccountForUser", () => {
  it("wipes a password account's full dataset only after the password verifies", async () => {
    const user = await createUser("Password owner");
    await seedFullData(user);

    const before = await countUserData(user.id, user.email);
    for (const count of Object.values(before)) {
      expect(count).toBeGreaterThan(0);
    }

    await expect(
      deleteAccountForUser({
        userId: user.id,
        confirmation: "DELETE",
        password: "wrong-password",
      }),
    ).rejects.toBeInstanceOf(AccountReauthError);

    expect(await countUserData(user.id, user.email)).toEqual(before);

    await expect(
      deleteAccountForUser({
        userId: user.id,
        confirmation: "DELETE",
      }),
    ).rejects.toBeInstanceOf(AccountReauthError);

    expect(await countUserData(user.id, user.email)).toEqual(before);

    const result = await deleteAccountForUser({
      userId: user.id,
      confirmation: "DELETE",
      password: PASSWORD,
    });

    expect(result).toEqual({ deleted: true, notifiedOwnerCount: 0 });

    const after = await countUserData(user.id, user.email);
    for (const count of Object.values(after)) {
      expect(count).toBe(0);
    }
  });

  it("requires the account email for a Google-only user and then wipes it", async () => {
    const user = await createUser("Google owner");
    await db.account.create({
      data: {
        userId: user.id,
        accountId: `google-${randomUUID()}`,
        providerId: "google",
      },
    });
    await createPeriod(user.id);

    await expect(
      deleteAccountForUser({
        userId: user.id,
        confirmation: "DELETE",
      }),
    ).rejects.toBeInstanceOf(AccountReauthError);

    await expect(
      deleteAccountForUser({
        userId: user.id,
        confirmation: "DELETE",
        email: "wrong@example.com",
      }),
    ).rejects.toBeInstanceOf(AccountReauthError);

    expect(await db.user.count({ where: { id: user.id } })).toBe(1);
    expect(await db.period.count({ where: { userId: user.id } })).toBe(1);

    const result = await deleteAccountForUser({
      userId: user.id,
      confirmation: "DELETE",
      email: user.email.toUpperCase(),
    });

    expect(result).toEqual({ deleted: true, notifiedOwnerCount: 0 });
    expect(await db.user.count({ where: { id: user.id } })).toBe(0);
    expect(await db.period.count({ where: { userId: user.id } })).toBe(0);
  });

  it("keeps the owner's chain valid and readable when a viewer deletes", async () => {
    const owner = await createUser("Owner");
    const viewer = await createUser("Viewer");
    await createCredentialAccount(viewer.id, PASSWORD);

    await createPeriod(owner.id);
    const invite = await createInviteForUser(owner.id, {});
    const relationship = await acceptInviteAsPartner(viewer.id, invite.token);

    const result = await deleteAccountForUser({
      userId: viewer.id,
      confirmation: "DELETE",
      password: PASSWORD,
    });

    expect(result).toEqual({ deleted: true, notifiedOwnerCount: 1 });
    expect(await db.user.count({ where: { id: viewer.id } })).toBe(0);
    expect(
      await db.partnerRelationship.count({ where: { id: relationship.id } }),
    ).toBe(0);

    const rows = await db.auditEvent.findMany({
      where: { ownerId: owner.id },
      orderBy: { sequence: "asc" },
    });
    expect(rows.map((row) => row.action)).toEqual([
      "INVITE_ACCEPTED",
      "PARTNER_REVOKED",
    ]);
    expect(rows[1].actorId).toBe(viewer.id);
    expect(rows[1].relationshipId).toBe(relationship.id);
    expect(verifyAuditChain(rows).valid).toBe(true);

    const audit = await getAuditLogForOwner(owner.id);
    expect(audit.integrity.valid).toBe(true);
    const revoked = audit.events.find(
      (event) => event.action === "PARTNER_REVOKED",
    );
    expect(revoked?.actorRole).toBe("partner");
    expect(revoked?.actorDisplayName).toBe("Former user");

    // The owner's own data is untouched.
    expect(await db.period.count({ where: { userId: owner.id } })).toBe(1);
    expect(await db.periodDay.count({ where: { period: { userId: owner.id } } })).toBe(1);
  });

  it("survives two users deleting each other at the same instant", async () => {
    const first = await createUser("First partner");
    const second = await createUser("Second partner");
    await createCredentialAccount(first.id, PASSWORD);
    await createCredentialAccount(second.id, PASSWORD);

    // Mutual sharing: each user is the other's active owner.
    const firstInvite = await createInviteForUser(first.id, {});
    await acceptInviteAsPartner(second.id, firstInvite.token);
    const secondInvite = await createInviteForUser(second.id, {});
    await acceptInviteAsPartner(first.id, secondInvite.token);

    await createPeriod(first.id);
    await createPeriod(second.id);

    // Both transactions lock the same two User rows in ascending id order, so
    // one waits instead of the pair deadlocking on each other.
    const results = await Promise.allSettled([
      deleteAccountForUser({
        userId: first.id,
        confirmation: "DELETE",
        password: PASSWORD,
      }),
      deleteAccountForUser({
        userId: second.id,
        confirmation: "DELETE",
        password: PASSWORD,
      }),
    ]);

    for (const result of results) {
      expect(result.status).toBe("fulfilled");
    }

    expect(
      await db.user.count({ where: { id: { in: [first.id, second.id] } } }),
    ).toBe(0);
    expect(
      await db.partnerRelationship.count({
        where: {
          OR: [
            { ownerId: { in: [first.id, second.id] } },
            { partnerId: { in: [first.id, second.id] } },
          ],
        },
      }),
    ).toBe(0);
    expect(
      await db.auditEvent.count({
        where: { ownerId: { in: [first.id, second.id] } },
      }),
    ).toBe(0);
  });
});

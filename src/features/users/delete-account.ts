import { verifyPassword } from "better-auth/crypto";
import { db } from "@/lib/db";
import { appendAuditEventTx } from "@/features/sharing/audit";

/** 404 for a session whose user row vanished first (e.g. a concurrent delete). */
export class AccountNotFoundError extends Error {
  constructor() {
    super("Account not found.");
    this.name = "AccountNotFoundError";
  }
}

/**
 * 403 for a failed re-authentication. Wrong password, missing password and a
 * mismatched OAuth email all end here instead of falling through to deletion.
 */
export class AccountReauthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AccountReauthError";
  }
}

export interface AccountAuthProfile {
  hasPassword: boolean;
}

export interface DeleteAccountResult {
  deleted: true;
  notifiedOwnerCount: number;
}

export async function getAccountAuthProfile(
  userId: string,
): Promise<AccountAuthProfile> {
  const row = await db.account.findFirst({
    where: {
      userId,
      providerId: "credential",
      password: { not: null },
    },
    select: { id: true },
  });

  return { hasPassword: Boolean(row) };
}

const MAX_DELETE_LOCK_ATTEMPTS = 3;

class LockSetChangedError extends Error {
  constructor() {
    super("Active owner lock set changed during account deletion.");
    this.name = "LockSetChangedError";
  }
}

export async function deleteAccountForUser(input: {
  userId: string;
  confirmation: "DELETE";
  password?: string;
  email?: string;
  now?: Date;
}): Promise<DeleteAccountResult> {
  // Enforce the confirmation invariant at the service boundary too, not just Zod.
  if (input.confirmation !== "DELETE") {
    throw new AccountReauthError("Confirmation phrase does not match.");
  }

  const now = input.now ?? new Date();

  const [user, credential] = await Promise.all([
    db.user.findUnique({
      where: { id: input.userId },
      select: { id: true, email: true },
    }),
    db.account.findFirst({
      where: {
        userId: input.userId,
        providerId: "credential",
        password: { not: null },
      },
      select: { password: true },
    }),
  ]);

  if (!user) {
    throw new AccountNotFoundError();
  }

  // Re-auth happens before the transaction: scrypt is slow, and holding row
  // locks while it runs would block every other owner's audit appends.
  if (credential && credential.password !== null) {
    if (typeof input.password !== "string" || input.password.length === 0) {
      throw new AccountReauthError("Incorrect password.");
    }
    const valid = await verifyPassword({
      hash: credential.password,
      password: input.password,
    });
    if (!valid) {
      throw new AccountReauthError("Incorrect password.");
    }
  } else {
    if (typeof input.email !== "string") {
      throw new AccountReauthError("Email does not match your account.");
    }
    if (
      input.email.trim().toLowerCase() !== user.email.trim().toLowerCase()
    ) {
      throw new AccountReauthError("Email does not match your account.");
    }
  }

  // Retry cleanly if a brand-new active share was accepted between the pre-lock
  // scan and acquiring the sorted locks, so cascade delete never drops a share
  // without appending PARTNER_REVOKED to that owner's audit chain.
  for (let attempt = 0; attempt < MAX_DELETE_LOCK_ATTEMPTS; attempt += 1) {
    try {
      return await db.$transaction(async (tx) => {
        const activeViewerRelationships = await tx.partnerRelationship.findMany(
          {
            where: { partnerId: input.userId, revokedAt: null },
            select: { id: true, ownerId: true },
            orderBy: [{ ownerId: "asc" }, { id: "asc" }],
          },
        );

        const idsToLock = [
          ...new Set([
            input.userId,
            ...activeViewerRelationships.map((rel) => rel.ownerId),
          ]),
        ].sort();

        // Ascending lock order is the deadlock guard: two users deleting each other
        // at the same moment wait on the same first row instead of forming a cycle.
        for (const id of idsToLock) {
          if (id === input.userId) {
            await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id} FOR UPDATE`;
          } else {
            await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id} FOR NO KEY UPDATE`;
          }
        }

        const existingUser = await tx.user.findUnique({
          where: { id: input.userId },
          select: { id: true, email: true },
        });
        if (!existingUser) {
          throw new AccountNotFoundError();
        }

        const lockedOwnerSet = new Set(
          idsToLock.filter((id) => id !== input.userId),
        );
        const confirmedActiveRelationships =
          await tx.partnerRelationship.findMany({
            where: {
              partnerId: input.userId,
              revokedAt: null,
            },
            select: { id: true, ownerId: true },
            orderBy: [{ ownerId: "asc" }, { id: "asc" }],
          });

        if (
          confirmedActiveRelationships.some(
            (rel) => !lockedOwnerSet.has(rel.ownerId),
          )
        ) {
          throw new LockSetChangedError();
        }

        for (const rel of confirmedActiveRelationships) {
          await appendAuditEventTx(tx, {
            ownerId: rel.ownerId,
            actorId: input.userId,
            relationshipId: rel.id,
            action: "PARTNER_REVOKED",
            now,
          });
        }

        // Verification rows have no user foreign key; drop this email's tokens so
        // a deleted account cannot keep spending them.
        const normalizedEmail = existingUser.email.trim().toLowerCase();
        await tx.verification.deleteMany({
          where: {
            OR: [
              { identifier: existingUser.email },
              { identifier: normalizedEmail },
              { value: existingUser.email },
              { value: normalizedEmail },
            ],
          },
        });

        await tx.user.delete({ where: { id: input.userId } });

        return {
          deleted: true,
          notifiedOwnerCount: confirmedActiveRelationships.length,
        };
      });
    } catch (error) {
      if (
        error instanceof LockSetChangedError &&
        attempt + 1 < MAX_DELETE_LOCK_ATTEMPTS
      ) {
        continue;
      }
      throw error;
    }
  }

  throw new LockSetChangedError();
}

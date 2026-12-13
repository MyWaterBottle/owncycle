import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import {
  MAX_ACTIVE_PARTNERS_PER_OWNER,
  MAX_PENDING_INVITES_PER_OWNER,
} from "@/features/sharing/invite-schemas";
import {
  acceptInviteAsPartner,
  cancelInviteForUser,
  createInviteForUser,
  InviteNotFoundError,
  InviteUnavailableError,
} from "@/features/sharing/invites";

let userCounter = 0;

async function createUser(label: string) {
  userCounter += 1;
  return db.user.create({
    data: {
      name: label,
      email: `invite-races-${Date.now()}-${userCounter}@example.com`,
      emailVerified: true,
    },
  });
}

async function seedActivePartners(ownerId: string, count: number) {
  for (let index = 0; index < count; index += 1) {
    const partner = await createUser(`Active ${index + 1}`);
    await db.partnerRelationship.create({
      data: { ownerId, partnerId: partner.id },
    });
  }
}

async function countActive(ownerId: string) {
  return db.partnerRelationship.count({
    where: { ownerId, revokedAt: null },
  });
}

beforeEach(async () => {
  await db.user.deleteMany();
});

afterAll(async () => {
  await db.$disconnect();
});

/**
 * The caps are upheld by a per-owner `FOR NO KEY UPDATE` row lock on `User`,
 * taken before each cap count (the accept path claims its invite row first), so
 * overlapping requests serialize instead of both reading a below-cap value.
 * These tests assert that invariant through the service layer; the raw-SQL test
 * at the end still shows the schema alone cannot enforce it.
 */
describe("partner cap holds under concurrency", () => {
  it(
    "keeps active partners <= MAX when two partners accept at the same time",
    async () => {
      const outcomes: Array<{ active: number; accepted: number }> = [];

      for (let run = 0; run < 10; run += 1) {
        const owner = await createUser("Owner");
        await seedActivePartners(owner.id, MAX_ACTIVE_PARTNERS_PER_OWNER - 1);
        const fifth = await createUser("Fifth");
        const sixth = await createUser("Sixth");
        const inviteForFifth = await createInviteForUser(owner.id, {
          label: "Fifth",
        });
        const inviteForSixth = await createInviteForUser(owner.id, {
          label: "Sixth",
        });

        const results = await Promise.allSettled([
          acceptInviteAsPartner(fifth.id, inviteForFifth.token),
          acceptInviteAsPartner(sixth.id, inviteForSixth.token),
        ]);

        outcomes.push({
          active: await countActive(owner.id),
          accepted: results.filter((result) => result.status === "fulfilled")
            .length,
        });
      }

      const worstActive = Math.max(...outcomes.map((row) => row.active));
      const worstAccepted = Math.max(...outcomes.map((row) => row.accepted));

      // Invariant: one free slot means at most one accept may succeed.
      expect(worstAccepted).toBeLessThanOrEqual(1);
      expect(worstActive).toBeLessThanOrEqual(MAX_ACTIVE_PARTNERS_PER_OWNER);
    },
  );

  it(
    "keeps pending invites <= MAX when the owner creates links at the same time",
    async () => {
      const observed: number[] = [];

      for (let run = 0; run < 10; run += 1) {
        const owner = await createUser("Owner");
        for (
          let index = 0;
          index < MAX_PENDING_INVITES_PER_OWNER - 1;
          index += 1
        ) {
          await createInviteForUser(owner.id, { label: `Seed ${index + 1}` });
        }

        await Promise.allSettled([
          createInviteForUser(owner.id, { label: "Race A" }),
          createInviteForUser(owner.id, { label: "Race B" }),
          createInviteForUser(owner.id, { label: "Race C" }),
        ]);

        observed.push(
          await db.partnerInvitation.count({
            where: { ownerId: owner.id, acceptedAt: null, revokedAt: null },
          }),
        );
      }

      expect(Math.max(...observed)).toBeLessThanOrEqual(
        MAX_PENDING_INVITES_PER_OWNER,
      );
    },
  );

  it("the schema alone still allows more active partners than the product cap", async () => {
    // No service call here, so the per-owner row lock is absent: two raw
    // transactions that both read count = 4 can both commit their insert.
    const owner = await createUser("Owner");
    await seedActivePartners(owner.id, MAX_ACTIVE_PARTNERS_PER_OWNER - 1);
    const fifth = await createUser("Fifth");
    const sixth = await createUser("Sixth");

    let releaseBarrier: () => void = () => {};
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });
    let arrived = 0;

    const guardThenInsert = async (partnerId: string) =>
      db.$transaction(async (tx) => {
        const active = await tx.partnerRelationship.count({
          where: { ownerId: owner.id, revokedAt: null },
        });
        arrived += 1;
        if (arrived === 2) releaseBarrier();
        await barrier;

        if (active >= MAX_ACTIVE_PARTNERS_PER_OWNER) {
          throw new Error("Sharing limit reached.");
        }
        return tx.partnerRelationship.create({
          data: { ownerId: owner.id, partnerId },
        });
      });

    const results = await Promise.allSettled([
      guardThenInsert(fifth.id),
      guardThenInsert(sixth.id),
    ]);

    expect(results.every((result) => result.status === "fulfilled")).toBe(true);
    expect(await countActive(owner.id)).toBe(
      MAX_ACTIVE_PARTNERS_PER_OWNER + 1,
    );
  });
});

describe("cancel and accept racing on the same invite", () => {
  it("never leaves an invite both accepted and revoked", async () => {
    for (let run = 0; run < 6; run += 1) {
      const owner = await createUser("Owner");
      const partner = await createUser("Partner");
      const invite = await createInviteForUser(owner.id, { label: "Race" });

      const [cancelResult, acceptResult] = await Promise.allSettled([
        cancelInviteForUser(owner.id, invite.invite.id),
        acceptInviteAsPartner(partner.id, invite.token),
      ]);

      const row = await db.partnerInvitation.findUniqueOrThrow({
        where: { id: invite.invite.id },
      });
      const relationshipCount = await db.partnerRelationship.count({
        where: { ownerId: owner.id },
      });

      // Exactly one operation wins.
      expect(
        [cancelResult.status, acceptResult.status].filter(
          (status) => status === "fulfilled",
        ),
      ).toHaveLength(1);

      // The contradictory state the CHECK constraint forbids never appears.
      expect(row.acceptedAt !== null && row.revokedAt !== null).toBe(false);

      if (acceptResult.status === "fulfilled") {
        expect(cancelResult.status).toBe("rejected");
        expect((cancelResult as PromiseRejectedResult).reason).toBeInstanceOf(
          InviteNotFoundError,
        );
        expect(row.acceptedAt).not.toBeNull();
        expect(row.revokedAt).toBeNull();
        expect(row.acceptedByUserId).toBe(partner.id);
        expect(relationshipCount).toBe(1);
      } else {
        expect(cancelResult.status).toBe("fulfilled");
        expect((acceptResult as PromiseRejectedResult).reason).toBeInstanceOf(
          InviteUnavailableError,
        );
        expect(row.acceptedAt).toBeNull();
        expect(row.acceptedByUserId).toBeNull();
        expect(row.revokedAt).not.toBeNull();
        expect(relationshipCount).toBe(0);
      }
    }
  });

  it("never leaves a relationship behind for a cancelled invite", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const invite = await createInviteForUser(owner.id, {});

    await Promise.allSettled([
      acceptInviteAsPartner(partner.id, invite.token),
      cancelInviteForUser(owner.id, invite.invite.id),
    ]);

    const relationships = await db.partnerRelationship.findMany({
      where: { invitationId: invite.invite.id },
    });
    const row = await db.partnerInvitation.findUniqueOrThrow({
      where: { id: invite.invite.id },
    });

    if (row.revokedAt !== null) {
      expect(relationships).toHaveLength(0);
    } else {
      expect(relationships).toHaveLength(1);
    }
  });
});

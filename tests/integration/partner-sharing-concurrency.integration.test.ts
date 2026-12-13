import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import {
  acceptInviteAsPartner,
  createInviteForUser,
} from "@/features/sharing/invites";
import {
  getPartnerDetailForViewer,
  getPartnerSummaryForViewer,
  PartnerRelationshipNotFoundError,
  revokePartnerForOwner,
  updateSharingPreferencesForOwner,
} from "@/features/sharing/partner";
import { verifyAuditChain } from "@/features/sharing/audit";

/**
 * Concurrency probes. Every appending path takes
 * `SELECT ... FOR NO KEY UPDATE` on the owner's `User` row first, so one owner's
 * chain must stay strictly sequential even when an owner write and several
 * partner reads overlap.
 */
let userCounter = 0;

async function createUser(label: string) {
  userCounter += 1;
  return db.user.create({
    data: {
      name: label,
      email: `races-${Date.now()}-${userCounter}@example.com`,
      emailVerified: true,
    },
  });
}

async function linkUsers(
  owner: { id: string },
  partner: { id: string },
): Promise<string> {
  const created = await createInviteForUser(owner.id, {});
  const accepted = await acceptInviteAsPartner(partner.id, created.token);
  return accepted.id;
}

async function rowsFor(ownerId: string) {
  return db.auditEvent.findMany({
    where: { ownerId },
    orderBy: { sequence: "asc" },
  });
}

function expectContiguous(sequences: number[], label: string): void {
  const expected = Array.from(
    { length: sequences.length },
    (_unused, index) => index + 1,
  );
  expect(sequences, label).toEqual(expected);
}

beforeEach(async () => {
  await db.user.deleteMany();
});

afterAll(async () => {
  await db.$disconnect();
});

describe("owner write racing partner reads", () => {
  it("keeps one strictly sequential chain across 3 concurrent rounds", async () => {
    for (let round = 0; round < 3; round += 1) {
      const owner = await createUser(`Owner ${round}`);
      const partner = await createUser(`Partner ${round}`);
      const relationshipId = await linkUsers(owner, partner);

      await updateSharingPreferencesForOwner(owner.id, relationshipId, {
        shareDetailView: true,
        shareDetailDates: true,
        shareDetailFlow: true,
      });

      const results = await Promise.allSettled([
        updateSharingPreferencesForOwner(owner.id, relationshipId, {
          shareCycleTiming: true,
        }),
        getPartnerSummaryForViewer(partner.id, relationshipId),
        getPartnerSummaryForViewer(partner.id, relationshipId),
        getPartnerDetailForViewer(partner.id, relationshipId),
        getPartnerDetailForViewer(partner.id, relationshipId),
      ]);

      expect(
        results.map((result) => result.status),
        `round ${round}`,
      ).toEqual([
        "fulfilled",
        "fulfilled",
        "fulfilled",
        "fulfilled",
        "fulfilled",
      ]);

      const rows = await rowsFor(owner.id);
      const sequences = rows.map((row) => row.sequence);

      expectContiguous(sequences, `round ${round} sequences`);
      expect(new Set(sequences).size).toBe(rows.length);
      expect(rows[0].prevHash).toBe("GENESIS");
      expect(verifyAuditChain(rows).valid).toBe(true);

      // 1 accept + 2 preference writes + 2 summaries + 2 detail views.
      expect(rows).toHaveLength(7);
      expect(
        rows.filter((row) => row.action === "PREFERENCES_UPDATED"),
      ).toHaveLength(2);
      expect(
        rows.filter((row) => row.action === "PARTNER_VIEWED_SUMMARY"),
      ).toHaveLength(2);
      expect(
        rows.filter((row) => row.action === "PARTNER_VIEWED_DETAIL"),
      ).toHaveLength(2);
    }
  });

  it("never appends a view once the revoke that ended the link has won", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);
    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareDetailView: true,
      shareDetailFlow: true,
    });

    const results = await Promise.allSettled([
      revokePartnerForOwner(owner.id, relationshipId),
      getPartnerSummaryForViewer(partner.id, relationshipId),
      getPartnerDetailForViewer(partner.id, relationshipId),
    ]);

    expect(results[0].status).toBe("fulfilled");

    const rows = await rowsFor(owner.id);
    const revoked = rows.find((row) => row.action === "PARTNER_REVOKED");
    expect(revoked).toBeDefined();
    const revokeSequence = revoked?.sequence ?? 0;

    expect(
      rows.filter(
        (row) =>
          (row.action === "PARTNER_VIEWED_SUMMARY" ||
            row.action === "PARTNER_VIEWED_DETAIL") &&
          row.sequence > revokeSequence,
      ),
    ).toHaveLength(0);

    expect(verifyAuditChain(rows).valid).toBe(true);
    const relationship = await db.partnerRelationship.findUniqueOrThrow({
      where: { id: relationshipId },
    });
    expect(relationship.revokedAt).not.toBeNull();
  });
});

describe("double concurrent revoke", () => {
  it("lets exactly one win and appends exactly one PARTNER_REVOKED", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);
    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareCycleTiming: true,
    });

    const results = await Promise.allSettled([
      revokePartnerForOwner(owner.id, relationshipId),
      revokePartnerForOwner(owner.id, relationshipId),
    ]);

    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter(
      (result): result is PromiseRejectedResult =>
        result.status === "rejected",
    );

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(PartnerRelationshipNotFoundError);

    const rows = await rowsFor(owner.id);
    expect(rows.filter((row) => row.action === "PARTNER_REVOKED")).toHaveLength(
      1,
    );
    expectContiguous(
      rows.map((row) => row.sequence),
      "double revoke sequences",
    );
    expect(verifyAuditChain(rows).valid).toBe(true);
  });

  it("keeps the chain valid when a preference write races the revoke", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);

    const results = await Promise.allSettled([
      revokePartnerForOwner(owner.id, relationshipId),
      updateSharingPreferencesForOwner(owner.id, relationshipId, {
        shareCycleTiming: true,
      }),
    ]);

    expect(results[0].status).toBe("fulfilled");
    if (results[1].status === "rejected") {
      expect(results[1].reason).toBeInstanceOf(PartnerRelationshipNotFoundError);
    }

    const rows = await rowsFor(owner.id);
    const revoked = rows.find((row) => row.action === "PARTNER_REVOKED");
    expect(revoked).toBeDefined();

    // A preference write that lost the race must not appear after the revoke.
    const preferenceWrites = rows.filter(
      (row) => row.action === "PREFERENCES_UPDATED",
    );
    expect(
      preferenceWrites.every(
        (row) => row.sequence < (revoked?.sequence ?? Number.POSITIVE_INFINITY),
      ),
    ).toBe(true);

    expectContiguous(
      rows.map((row) => row.sequence),
      "revoke vs update sequences",
    );
    expect(verifyAuditChain(rows).valid).toBe(true);
  });
});

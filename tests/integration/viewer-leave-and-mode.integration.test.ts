import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import {
  acceptInviteAsPartner,
  createInviteForUser,
} from "@/features/sharing/invites";
import {
  getPartnerDetailForViewer,
  getPartnerSummaryForViewer,
  leavePartnerRelationshipForViewer,
  PartnerAccessDeniedError,
  PartnerRelationshipNotFoundError,
  revokePartnerForOwner,
  updateSharingPreferencesForOwner,
} from "@/features/sharing/partner";
import { verifyAuditChain } from "@/features/sharing/audit";

let userCounter = 0;

async function createUser(label: string) {
  userCounter += 1;
  return db.user.create({
    data: {
      name: label,
      email: `viewer-${Date.now()}-${userCounter}@example.com`,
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

const ALL_SHARING_ON = {
  shareCycleTiming: true,
  shareHeavyFlowHeadsUp: true,
  shareDetailView: true,
  shareDetailDates: true,
  shareDetailFlow: true,
} as const;

beforeEach(async () => {
  // Cascade covers periods, relationships, preferences and audit events.
  await db.user.deleteMany();
});

afterAll(async () => {
  await db.$disconnect();
});

describe("viewer-side leave", () => {
  it("revokes the relationship, blocks later reads, and logs the revoke as the partner", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);

    await updateSharingPreferencesForOwner(
      owner.id,
      relationshipId,
      ALL_SHARING_ON,
    );
    await createPeriodForUser(owner.id);

    await expect(
      getPartnerSummaryForViewer(partner.id, relationshipId),
    ).resolves.toMatchObject({ relationshipId });
    await expect(
      getPartnerDetailForViewer(partner.id, relationshipId),
    ).resolves.toMatchObject({ relationshipId });

    await leavePartnerRelationshipForViewer(partner.id, relationshipId);

    const relationship = await db.partnerRelationship.findUniqueOrThrow({
      where: { id: relationshipId },
    });
    expect(relationship.revokedAt).not.toBeNull();

    // Every later read is denied, and detail does not fall through to the
    // "detailed view is off" branch either.
    await expect(
      getPartnerSummaryForViewer(partner.id, relationshipId),
    ).rejects.toBeInstanceOf(PartnerAccessDeniedError);
    await expect(
      getPartnerDetailForViewer(partner.id, relationshipId),
    ).rejects.toBeInstanceOf(PartnerAccessDeniedError);

    const rows = await db.auditEvent.findMany({
      where: { ownerId: owner.id },
      orderBy: { sequence: "asc" },
    });
    const revoke = rows.find((row) => row.action === "PARTNER_REVOKED");
    expect(revoke).toBeDefined();
    expect(revoke?.actorId).toBe(partner.id);
    expect(revoke?.relationshipId).toBe(relationshipId);
    expect(verifyAuditChain(rows).valid).toBe(true);

    // No health data reaches the audit chain.
    const dump = JSON.stringify(rows);
    expect(dump).not.toContain("flowLevel");
    expect(dump).not.toContain("startDate");
  });

  it("refuses the owner's own id and leaves the link intact", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);

    await expect(
      leavePartnerRelationshipForViewer(owner.id, relationshipId),
    ).rejects.toBeInstanceOf(PartnerRelationshipNotFoundError);

    const relationship = await db.partnerRelationship.findUniqueOrThrow({
      where: { id: relationshipId },
    });
    expect(relationship.revokedAt).toBeNull();

    // A refused leave writes nothing to the owner's chain.
    const rows = await db.auditEvent.findMany({ where: { ownerId: owner.id } });
    expect(rows.some((row) => row.action === "PARTNER_REVOKED")).toBe(false);
  });

  it("refuses a stranger and an already-revoked relationship", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const stranger = await createUser("Stranger");
    const relationshipId = await linkUsers(owner, partner);

    await expect(
      leavePartnerRelationshipForViewer(stranger.id, relationshipId),
    ).rejects.toBeInstanceOf(PartnerRelationshipNotFoundError);

    await revokePartnerForOwner(owner.id, relationshipId);

    await expect(
      leavePartnerRelationshipForViewer(partner.id, relationshipId),
    ).rejects.toBeInstanceOf(PartnerRelationshipNotFoundError);

    const rows = await db.auditEvent.findMany({
      where: { ownerId: owner.id },
      orderBy: { sequence: "asc" },
    });
    // Only the owner's own revoke is recorded, exactly once.
    expect(rows.filter((row) => row.action === "PARTNER_REVOKED")).toHaveLength(
      1,
    );
    expect(rows.at(-1)?.actorId).toBe(owner.id);
    expect(verifyAuditChain(rows).valid).toBe(true);
  });
});

describe("User.trackingEnabled", () => {
  it("defaults to true", async () => {
    const user = await createUser("Owner");
    expect(user.trackingEnabled).toBe(true);
  });

  it("toggles both ways without touching saved periods", async () => {
    const user = await createUser("Owner");
    const periodId = await createPeriodForUser(user.id);

    const off = await db.user.update({
      where: { id: user.id },
      data: { trackingEnabled: false },
      select: { trackingEnabled: true },
    });
    expect(off.trackingEnabled).toBe(false);

    const on = await db.user.update({
      where: { id: user.id },
      data: { trackingEnabled: true },
      select: { trackingEnabled: true },
    });
    expect(on.trackingEnabled).toBe(true);

    const periods = await db.period.findMany({ where: { userId: user.id } });
    expect(periods).toHaveLength(1);
    expect(periods[0].id).toBe(periodId);
    expect(periods[0].startDate.toISOString()).toBe(
      "2026-12-01T00:00:00.000Z",
    );
    expect(periods[0].endDate).toBeNull();
  });
});

/** One synthetic ongoing period; dates are placeholders, never real health data. */
async function createPeriodForUser(userId: string): Promise<string> {
  const period = await db.period.create({
    data: {
      userId,
      startDate: new Date("2026-12-01T00:00:00.000Z"),
      endDate: null,
      days: {
        create: [
          {
            date: new Date("2026-12-02T00:00:00.000Z"),
            flowLevel: "HEAVY",
          },
        ],
      },
    },
    select: { id: true },
  });
  return period.id;
}

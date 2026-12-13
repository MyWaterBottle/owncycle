import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import {
  MAX_PENDING_INVITES_PER_OWNER,
  INVITE_TTL_HOURS,
} from "@/features/sharing/invite-schemas";
import {
  acceptInviteAsPartner,
  cancelInviteForUser,
  createInviteForUser,
  getSharingOverviewForUser,
  hashInviteToken,
  InviteAlreadyLinkedError,
  InviteLimitError,
  InviteNotFoundError,
  InviteSelfAcceptError,
  InviteUnavailableError,
  maskEmail,
  type AcceptedRelationshipDto,
} from "@/features/sharing/invites";

let userCounter = 0;

async function createUser(label: string) {
  userCounter += 1;
  return db.user.create({
    data: {
      name: label,
      email: `invites-${Date.now()}-${userCounter}@example.com`,
      emailVerified: true,
    },
  });
}

beforeEach(async () => {
  // User deletion cascades to PartnerInvitation and PartnerRelationship.
  await db.user.deleteMany();
});

afterAll(async () => {
  await db.$disconnect();
});

describe("invite creation", () => {
  it("stores only a SHA-256 hash of the token, then accepts exactly once", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");

    const created = await createInviteForUser(owner.id, { label: "Alex" });

    expect(created.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(created.invitePath).toBe(`/invite/${created.token}`);
    expect(created.invite.label).toBe("Alex");
    // expiresAt is computed from the caller's clock just before the insert, so
    // it can trail the database-stamped createdAt by a few milliseconds.
    const ttlMs =
      new Date(created.invite.expiresAt).getTime() -
      new Date(created.invite.createdAt).getTime();
    expect(ttlMs).toBeGreaterThan(INVITE_TTL_HOURS * 3_600_000 - 5_000);
    expect(ttlMs).toBeLessThanOrEqual(INVITE_TTL_HOURS * 3_600_000);

    const row = await db.partnerInvitation.findUniqueOrThrow({
      where: { id: created.invite.id },
    });
    expect(row.tokenHash).toBe(hashInviteToken(created.token));
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    // The raw token must never be recoverable from a database dump.
    expect(JSON.stringify(row)).not.toContain(created.token);
    expect(row.acceptedAt).toBeNull();
    expect(row.acceptedByUserId).toBeNull();
    expect(row.revokedAt).toBeNull();

    const accepted = await acceptInviteAsPartner(partner.id, created.token);
    expect(accepted.ownerDisplayName).toBe("Owner");
    expect(accepted.id).toMatch(/^[0-9a-f-]{36}$/);

    const relationship = await db.partnerRelationship.findUniqueOrThrow({
      where: { id: accepted.id },
    });
    expect(relationship.ownerId).toBe(owner.id);
    expect(relationship.partnerId).toBe(partner.id);
    expect(relationship.invitationId).toBe(created.invite.id);
    expect(relationship.revokedAt).toBeNull();

    const claimed = await db.partnerInvitation.findUniqueOrThrow({
      where: { id: created.invite.id },
    });
    expect(claimed.acceptedAt).not.toBeNull();
    expect(claimed.acceptedByUserId).toBe(partner.id);

    const ownerView = await getSharingOverviewForUser(owner.id);
    expect(ownerView.pendingInvites).toHaveLength(0);
    expect(ownerView.activePartners).toHaveLength(1);
    expect(ownerView.activePartners[0].partnerEmailMasked).toBe(
      maskEmail(partner.email),
    );
    // The full address never leaves the server, even to the owner.
    expect(JSON.stringify(ownerView)).not.toContain(partner.email);
    expect(ownerView.activePartners[0].partnerName).toBe("Partner");
    expect(ownerView.linkedOwners).toHaveLength(0);

    const partnerView = await getSharingOverviewForUser(partner.id);
    expect(partnerView.activePartners).toHaveLength(0);
    expect(partnerView.pendingInvites).toHaveLength(0);
    expect(partnerView.linkedOwners).toHaveLength(1);
    // The partner learns a display name only, never the owner's email.
    expect(partnerView.linkedOwners[0].ownerDisplayName).toBe("Owner");
    expect(JSON.stringify(partnerView)).not.toContain(owner.email);
  });

  it("falls back to a neutral owner name and never leaks the owner email", async () => {
    const owner = await createUser("");
    const partner = await createUser("Partner");
    const created = await createInviteForUser(owner.id, {});

    const accepted = await acceptInviteAsPartner(partner.id, created.token);
    expect(accepted.ownerDisplayName).toBe("Account owner");
  });

  it("supports multiple viewers under one owner", async () => {
    const owner = await createUser("Owner");
    const first = await createUser("First");
    const second = await createUser("Second");

    const inviteA = await createInviteForUser(owner.id, { label: "First" });
    const inviteB = await createInviteForUser(owner.id, { label: "Second" });

    await expect(
      acceptInviteAsPartner(first.id, inviteA.token),
    ).resolves.toMatchObject({ ownerDisplayName: "Owner" });
    await expect(
      acceptInviteAsPartner(second.id, inviteB.token),
    ).resolves.toMatchObject({ ownerDisplayName: "Owner" });

    const overview = await getSharingOverviewForUser(owner.id);
    expect(overview.activePartners).toHaveLength(2);
    expect(
      overview.activePartners.map((row) => row.partnerEmailMasked).sort(),
    ).toEqual([maskEmail(first.email), maskEmail(second.email)].sort());
    expect(JSON.stringify(overview)).not.toContain(first.email);
    expect(JSON.stringify(overview)).not.toContain(second.email);
    expect(overview.pendingInvites).toHaveLength(0);

    const firstView = await getSharingOverviewForUser(first.id);
    expect(firstView.linkedOwners).toHaveLength(1);
    const secondView = await getSharingOverviewForUser(second.id);
    expect(secondView.linkedOwners).toHaveLength(1);
    expect(await db.partnerRelationship.count({ where: { ownerId: owner.id } }))
      .toBe(2);
  });
});

describe("invite rejection paths", () => {
  it("rejects an expired invite and creates nothing", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");

    const staleNow = new Date(Date.now() - (INVITE_TTL_HOURS + 1) * 3_600_000);
    const created = await createInviteForUser(owner.id, {}, staleNow);
    expect(new Date(created.invite.expiresAt).getTime()).toBeLessThan(
      Date.now(),
    );

    await expect(
      acceptInviteAsPartner(partner.id, created.token),
    ).rejects.toBeInstanceOf(InviteUnavailableError);

    expect(
      await db.partnerRelationship.count({ where: { partnerId: partner.id } }),
    ).toBe(0);
    const row = await db.partnerInvitation.findUniqueOrThrow({
      where: { id: created.invite.id },
    });
    expect(row.acceptedAt).toBeNull();
  });

  it("rejects a cancelled invite", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");

    const created = await createInviteForUser(owner.id, {});
    await cancelInviteForUser(owner.id, created.invite.id);

    await expect(
      acceptInviteAsPartner(partner.id, created.token),
    ).rejects.toBeInstanceOf(InviteUnavailableError);

    const overview = await getSharingOverviewForUser(owner.id);
    expect(overview.pendingInvites).toHaveLength(0);

    // Cancelling twice (or someone else's link) is a plain not-found.
    await expect(
      cancelInviteForUser(owner.id, created.invite.id),
    ).rejects.toBeInstanceOf(InviteNotFoundError);
    await expect(
      cancelInviteForUser(partner.id, created.invite.id),
    ).rejects.toBeInstanceOf(InviteNotFoundError);
  });

  it("rejects an already-used invite on a second accept", async () => {
    const owner = await createUser("Owner");
    const first = await createUser("First");
    const second = await createUser("Second");

    const created = await createInviteForUser(owner.id, {});
    await acceptInviteAsPartner(first.id, created.token);

    await expect(
      acceptInviteAsPartner(second.id, created.token),
    ).rejects.toBeInstanceOf(InviteUnavailableError);
    await expect(
      acceptInviteAsPartner(first.id, created.token),
    ).rejects.toBeInstanceOf(InviteUnavailableError);

    expect(
      await db.partnerRelationship.count({ where: { ownerId: owner.id } }),
    ).toBe(1);
  });

  it("rejects an unknown token without revealing whether an invite exists", async () => {
    const stranger = await createUser("Stranger");

    await expect(
      acceptInviteAsPartner(stranger.id, "z".repeat(43)),
    ).rejects.toBeInstanceOf(InviteUnavailableError);
    await expect(
      acceptInviteAsPartner(stranger.id, "z".repeat(43)),
    ).rejects.toBeInstanceOf(InviteUnavailableError);
  });

  it("rejects a self-accept and enforces the CHECK constraints", async () => {
    const owner = await createUser("Owner");
    const created = await createInviteForUser(owner.id, {});

    await expect(
      acceptInviteAsPartner(owner.id, created.token),
    ).rejects.toBeInstanceOf(InviteSelfAcceptError);
    expect(
      await db.partnerRelationship.count({ where: { ownerId: owner.id } }),
    ).toBe(0);

    const stillOpen = await db.partnerInvitation.findUniqueOrThrow({
      where: { id: created.invite.id },
    });
    expect(stillOpen.acceptedAt).toBeNull();

    await expect(
      db.partnerRelationship.create({
        data: { ownerId: owner.id, partnerId: owner.id },
      }),
    ).rejects.toThrow(/PartnerRelationship_no_self_link|23514/);

    await expect(
      db.partnerInvitation.update({
        where: { id: created.invite.id },
        data: { acceptedByUserId: owner.id },
      }),
    ).rejects.toThrow(/PartnerInvitation_no_self_accept|23514/);
  });
});

describe("invite limits", () => {
  it("caps pending invites per owner at MAX_PENDING_INVITES_PER_OWNER", async () => {
    const owner = await createUser("Owner");

    for (let index = 0; index < MAX_PENDING_INVITES_PER_OWNER; index += 1) {
      await createInviteForUser(owner.id, { label: `Link ${index + 1}` });
    }

    await expect(createInviteForUser(owner.id, {})).rejects.toBeInstanceOf(
      InviteLimitError,
    );
    expect(
      await db.partnerInvitation.count({ where: { ownerId: owner.id } }),
    ).toBe(MAX_PENDING_INVITES_PER_OWNER);

    // Freeing a slot lets the owner create again.
    const pending = await getSharingOverviewForUser(owner.id);
    await cancelInviteForUser(owner.id, pending.pendingInvites[0].id);

    await expect(createInviteForUser(owner.id, {})).resolves.toMatchObject({
      invite: { label: null },
    });
  });

  it("does not count expired invites or another owner's invites", async () => {
    const owner = await createUser("Owner");
    const other = await createUser("Other");

    const staleNow = new Date(Date.now() - (INVITE_TTL_HOURS + 1) * 3_600_000);
    for (let index = 0; index < MAX_PENDING_INVITES_PER_OWNER; index += 1) {
      await createInviteForUser(owner.id, {}, staleNow);
    }
    for (let index = 0; index < MAX_PENDING_INVITES_PER_OWNER; index += 1) {
      await createInviteForUser(other.id, {});
    }

    await expect(createInviteForUser(owner.id, {})).resolves.toBeDefined();
    expect((await getSharingOverviewForUser(owner.id)).pendingInvites).toHaveLength(
      1,
    );
  });
});

describe("simultaneous accepts", () => {
  it("lets only one of two different partners win the same token", async () => {
    const owner = await createUser("Owner");
    const first = await createUser("First");
    const second = await createUser("Second");

    const created = await createInviteForUser(owner.id, {});

    const results = await Promise.allSettled([
      acceptInviteAsPartner(first.id, created.token),
      acceptInviteAsPartner(second.id, created.token),
    ]);

    const fulfilled = results.filter(
      (result): result is PromiseFulfilledResult<AcceptedRelationshipDto> =>
        result.status === "fulfilled",
    );
    const rejected = results.filter(
      (result): result is PromiseRejectedResult =>
        result.status === "rejected",
    );

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(InviteUnavailableError);
    expect(
      await db.partnerRelationship.count({
        where: { ownerId: owner.id, revokedAt: null },
      }),
    ).toBe(1);
    expect(
      await db.partnerInvitation.count({
        where: { ownerId: owner.id, acceptedAt: { not: null } },
      }),
    ).toBe(1);
  });

  it("lets one partner accept only one of two links, leaving the loser unused", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");

    const firstInvite = await createInviteForUser(owner.id, { label: "One" });
    const secondInvite = await createInviteForUser(owner.id, { label: "Two" });

    const results = await Promise.allSettled([
      acceptInviteAsPartner(partner.id, firstInvite.token),
      acceptInviteAsPartner(partner.id, secondInvite.token),
    ]);

    const rejected = results.filter(
      (result): result is PromiseRejectedResult =>
        result.status === "rejected",
    );

    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(InviteAlreadyLinkedError);

    expect(
      await db.partnerRelationship.count({
        where: { ownerId: owner.id, revokedAt: null },
      }),
    ).toBe(1);

    // The losing transaction rolled back its claim, so its invite is still usable.
    const invites = await db.partnerInvitation.findMany({
      where: { ownerId: owner.id },
      orderBy: { createdAt: "asc" },
      select: { id: true, acceptedAt: true },
    });
    expect(invites).toHaveLength(2);
    expect(invites.filter((invite) => invite.acceptedAt !== null)).toHaveLength(
      1,
    );
    expect(
      invites.filter((invite) => invite.acceptedAt === null),
    ).toHaveLength(1);
  });
});

import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import {
  INVITE_TTL_HOURS,
  MAX_ACTIVE_PARTNERS_PER_OWNER,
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
} from "@/features/sharing/invites";

const TTL_MS = INVITE_TTL_HOURS * 3_600_000;

let userCounter = 0;

async function createUser(label: string) {
  userCounter += 1;
  return db.user.create({
    data: {
      name: label,
      email: `invite-edges-${Date.now()}-${userCounter}@example.com`,
      emailVerified: true,
    },
  });
}

async function linkDirectly(ownerId: string, partnerId: string) {
  return db.partnerRelationship.create({ data: { ownerId, partnerId } });
}

async function fillActivePartners(ownerId: string, count: number) {
  const partners = [];
  for (let index = 0; index < count; index += 1) {
    partners.push(await createUser(`Existing ${index + 1}`));
  }
  for (const partner of partners) {
    await linkDirectly(ownerId, partner.id);
  }
  return partners;
}

beforeEach(async () => {
  await db.user.deleteMany();
});

afterAll(async () => {
  await db.$disconnect();
});

describe("expiry boundary: the predicate is expiresAt > now, never >=", () => {
  it("rejects an accept at exactly expiresAt and accepts 1ms earlier", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const invite = await createInviteForUser(owner.id, { label: "Edge" });
    const expiresAt = new Date(invite.invite.expiresAt);

    await expect(
      acceptInviteAsPartner(partner.id, invite.token, expiresAt),
    ).rejects.toBeInstanceOf(InviteUnavailableError);

    // The claim must be untouched by the rejected attempt.
    const untouched = await db.partnerInvitation.findUniqueOrThrow({
      where: { id: invite.invite.id },
    });
    expect(untouched.acceptedAt).toBeNull();
    expect(untouched.acceptedByUserId).toBeNull();
    expect(
      await db.partnerRelationship.count({ where: { ownerId: owner.id } }),
    ).toBe(0);

    await expect(
      acceptInviteAsPartner(
        partner.id,
        invite.token,
        new Date(expiresAt.getTime() - 1),
      ),
    ).resolves.toMatchObject({ ownerDisplayName: "Owner" });
  });

  it("refuses to cancel at exactly expiresAt and cancels 1ms earlier", async () => {
    const owner = await createUser("Owner");
    const expiring = await createInviteForUser(owner.id, { label: "A" });
    const stillLive = await createInviteForUser(owner.id, { label: "B" });
    const expiringAt = new Date(expiring.invite.expiresAt);
    const stillLiveAt = new Date(stillLive.invite.expiresAt);

    await expect(
      cancelInviteForUser(owner.id, expiring.invite.id, expiringAt),
    ).rejects.toBeInstanceOf(InviteNotFoundError);
    expect(
      (
        await db.partnerInvitation.findUniqueOrThrow({
          where: { id: expiring.invite.id },
        })
      ).revokedAt,
    ).toBeNull();

    await expect(
      cancelInviteForUser(
        owner.id,
        stillLive.invite.id,
        new Date(stillLiveAt.getTime() - 1),
      ),
    ).resolves.toBeUndefined();
  });

  it("hides an invite from the overview at exactly expiresAt", async () => {
    const owner = await createUser("Owner");
    const invite = await createInviteForUser(owner.id, { label: "Edge" });
    const expiresAt = new Date(invite.invite.expiresAt);

    expect(
      (await getSharingOverviewForUser(owner.id, expiresAt)).pendingInvites,
    ).toHaveLength(0);
    expect(
      (
        await getSharingOverviewForUser(
          owner.id,
          new Date(expiresAt.getTime() - 1),
        )
      ).pendingInvites,
    ).toHaveLength(1);
  });

  it("does not count an invite that expires exactly now against the pending cap", async () => {
    const owner = await createUser("Owner");
    const now = new Date();
    // expiresAt === now for all five, so `expiresAt > now` must skip them.
    for (let index = 0; index < MAX_ACTIVE_PARTNERS_PER_OWNER; index += 1) {
      await createInviteForUser(owner.id, {}, new Date(now.getTime() - TTL_MS));
    }

    await expect(
      createInviteForUser(owner.id, {}, now),
    ).resolves.toMatchObject({ invite: { label: null } });
    expect(
      await db.partnerInvitation.count({ where: { ownerId: owner.id } }),
    ).toBe(MAX_ACTIVE_PARTNERS_PER_OWNER + 1);
  });

  it("sets expiresAt to exactly now + INVITE_TTL_HOURS", async () => {
    const owner = await createUser("Owner");
    const now = new Date();
    const invite = await createInviteForUser(owner.id, {}, now);
    expect(invite.invite.expiresAt).toBe(
      new Date(now.getTime() + TTL_MS).toISOString(),
    );
  });
});

describe("cross-user cancellation is an IDOR dead end", () => {
  it("gives a stranger a not-found and leaves the owner's invite usable", async () => {
    const owner = await createUser("Owner");
    const stranger = await createUser("Stranger");
    const recipient = await createUser("Recipient");
    const invite = await createInviteForUser(owner.id, { label: "Alex" });

    await expect(
      cancelInviteForUser(stranger.id, invite.invite.id),
    ).rejects.toBeInstanceOf(InviteNotFoundError);

    const row = await db.partnerInvitation.findUniqueOrThrow({
      where: { id: invite.invite.id },
    });
    expect(row.revokedAt).toBeNull();
    expect(row.ownerId).toBe(owner.id);
    expect(
      (await getSharingOverviewForUser(owner.id)).pendingInvites,
    ).toHaveLength(1);

    // Proof the token was untouched: someone else can still accept it.
    await expect(
      acceptInviteAsPartner(recipient.id, invite.token),
    ).resolves.toMatchObject({ ownerDisplayName: "Owner" });
    expect(
      await db.partnerRelationship.count({
        where: { ownerId: owner.id, partnerId: stranger.id },
      }),
    ).toBe(0);
  });

  it("answers identically for a non-existent invite id", async () => {
    const stranger = await createUser("Stranger");
    await expect(
      cancelInviteForUser(stranger.id, "99999999-9999-4999-8999-999999999999"),
    ).rejects.toBeInstanceOf(InviteNotFoundError);
  });

  it("cannot cancel an invite that was already accepted", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const invite = await createInviteForUser(owner.id, {});
    await acceptInviteAsPartner(partner.id, invite.token);

    await expect(
      cancelInviteForUser(owner.id, invite.invite.id),
    ).rejects.toBeInstanceOf(InviteNotFoundError);

    const row = await db.partnerInvitation.findUniqueOrThrow({
      where: { id: invite.invite.id },
    });
    expect(row.acceptedAt).not.toBeNull();
    expect(row.revokedAt).toBeNull();
  });

  it("treats an uppercase uuid as a different id at the service layer (the route normalizes first)", async () => {
    const owner = await createUser("Owner");
    const invite = await createInviteForUser(owner.id, {});

    await expect(
      cancelInviteForUser(owner.id, invite.invite.id.toUpperCase()),
    ).rejects.toBeInstanceOf(InviteNotFoundError);
    await expect(
      cancelInviteForUser(owner.id, invite.invite.id),
    ).resolves.toBeUndefined();
  });
});

describe("re-inviting a previously revoked partner", () => {
  it("creates a new active link while keeping the revoked row for audit", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");

    const first = await createInviteForUser(owner.id, { label: "First" });
    const firstAccepted = await acceptInviteAsPartner(partner.id, first.token);

    await db.partnerRelationship.update({
      where: { id: firstAccepted.id },
      data: { revokedAt: new Date() },
    });
    expect(
      (await getSharingOverviewForUser(owner.id)).activePartners,
    ).toHaveLength(0);

    const second = await createInviteForUser(owner.id, { label: "Second" });
    const secondAccepted = await acceptInviteAsPartner(partner.id, second.token);
    expect(secondAccepted.id).not.toBe(firstAccepted.id);

    const rows = await db.partnerRelationship.findMany({
      where: { ownerId: owner.id, partnerId: partner.id },
      orderBy: { createdAt: "asc" },
    });
    expect(rows).toHaveLength(2);
    expect(rows.filter((row) => row.revokedAt === null)).toHaveLength(1);
    expect(rows.filter((row) => row.revokedAt !== null)).toHaveLength(1);
    expect(
      (await getSharingOverviewForUser(owner.id)).activePartners,
    ).toHaveLength(1);
  });

  it("still blocks a second active link for the same pair", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const first = await createInviteForUser(owner.id, {});
    await acceptInviteAsPartner(partner.id, first.token);

    const duplicate = await linkDirectly(owner.id, partner.id).catch(
      (error: unknown) => error,
    );
    expect((duplicate as { code?: string }).code).toBe("P2002");

    const second = await createInviteForUser(owner.id, {});
    await expect(
      acceptInviteAsPartner(partner.id, second.token),
    ).rejects.toBeInstanceOf(InviteAlreadyLinkedError);

    // The losing accept rolled its claim back; the link stays usable.
    const unclaimed = await db.partnerInvitation.findUniqueOrThrow({
      where: { id: second.invite.id },
    });
    expect(unclaimed.acceptedAt).toBeNull();
    expect(
      await db.partnerRelationship.count({
        where: { ownerId: owner.id, revokedAt: null },
      }),
    ).toBe(1);
  });
});

describe("two-way sharing", () => {
  it("lets A view B while B views A, and still blocks a self-link", async () => {
    const a = await createUser("Alice");
    const b = await createUser("Bob");

    const aInvitesB = await createInviteForUser(a.id, { label: "Bob" });
    await acceptInviteAsPartner(b.id, aInvitesB.token);

    const bInvitesA = await createInviteForUser(b.id, { label: "Alice" });
    await acceptInviteAsPartner(a.id, bInvitesA.token);

    const rows = await db.partnerRelationship.findMany({
      where: { revokedAt: null },
    });
    expect(rows).toHaveLength(2);
    expect(rows).toContainEqual(
      expect.objectContaining({ ownerId: a.id, partnerId: b.id }),
    );
    expect(rows).toContainEqual(
      expect.objectContaining({ ownerId: b.id, partnerId: a.id }),
    );

    const aView = await getSharingOverviewForUser(a.id);
    expect(aView.activePartners).toHaveLength(1);
    expect(aView.linkedOwners).toHaveLength(1);
    expect(aView.activePartners[0].partnerEmailMasked).toBe(maskEmail(b.email));
    expect(JSON.stringify(aView)).not.toContain(b.email);
    expect(aView.linkedOwners[0].ownerDisplayName).toBe("Bob");

    const bView = await getSharingOverviewForUser(b.id);
    expect(bView.activePartners).toHaveLength(1);
    expect(bView.linkedOwners).toHaveLength(1);
    expect(bView.linkedOwners[0].ownerDisplayName).toBe("Alice");

    // Bidirectional links never become a self-link.
    const selfInvite = await createInviteForUser(a.id, {});
    await expect(
      acceptInviteAsPartner(a.id, selfInvite.token),
    ).rejects.toBeInstanceOf(InviteSelfAcceptError);
    await expect(
      linkDirectly(a.id, a.id),
    ).rejects.toThrow(/PartnerRelationship_no_self_link|23514/);
  });
});

describe("database CHECK constraints and partial unique index", () => {
  it("ships the invite constraints and indexes named in the migration", async () => {
    const constraints = await db.$queryRaw<Array<{ constraint_name: string }>>`
      SELECT constraint_name::text AS constraint_name
      FROM information_schema.table_constraints
      WHERE table_name IN ('PartnerInvitation', 'PartnerRelationship')
    `;
    const names = constraints.map((row) => row.constraint_name);
    expect(names).toContain("PartnerInvitation_not_accepted_and_revoked");
    expect(names).toContain("PartnerInvitation_no_self_accept");
    expect(names).toContain("PartnerRelationship_no_self_link");

    const indexes = await db.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname::text AS indexname
      FROM pg_indexes
      WHERE tablename IN ('PartnerInvitation', 'PartnerRelationship')
    `;
    const indexNames = indexes.map((row) => row.indexname);
    expect(indexNames).toContain("PartnerRelationship_active_owner_partner_key");
    expect(indexNames).toContain("PartnerInvitation_tokenHash_key");
    expect(indexNames).toContain("PartnerRelationship_invitationId_key");
  });

  it("refuses a row that is both accepted and revoked (Prisma path)", async () => {
    const owner = await createUser("Owner");
    const invite = await createInviteForUser(owner.id, {});

    await expect(
      db.partnerInvitation.update({
        where: { id: invite.invite.id },
        data: { acceptedAt: new Date(), revokedAt: new Date() },
      }),
    ).rejects.toThrow(/PartnerInvitation_not_accepted_and_revoked/);

    const row = await db.partnerInvitation.findUniqueOrThrow({
      where: { id: invite.invite.id },
    });
    expect(row.acceptedAt).toBeNull();
    expect(row.revokedAt).toBeNull();
  });

  it("refuses a row that is both accepted and revoked (raw SQL path)", async () => {
    const owner = await createUser("Owner");
    const invite = await createInviteForUser(owner.id, {});

    const error = await db
      .$executeRaw`UPDATE "PartnerInvitation" SET "acceptedAt" = now(), "revokedAt" = now() WHERE "id" = ${invite.invite.id}`
      .catch((cause: unknown) => cause);

    expect(String(error)).toMatch(/23514/);
    expect(String(error)).toMatch(/PartnerInvitation_not_accepted_and_revoked/);
    expect(
      (
        await db.partnerInvitation.findUniqueOrThrow({
          where: { id: invite.invite.id },
        })
      ).revokedAt,
    ).toBeNull();
  });

  it("refuses an owner as the acceptor of their own invite", async () => {
    const owner = await createUser("Owner");
    const invite = await createInviteForUser(owner.id, {});

    await expect(
      db.partnerInvitation.update({
        where: { id: invite.invite.id },
        data: { acceptedByUserId: owner.id },
      }),
    ).rejects.toThrow(/PartnerInvitation_no_self_accept/);

    // A different acceptor is allowed by the constraint.
    const partner = await createUser("Partner");
    await expect(
      db.partnerInvitation.update({
        where: { id: invite.invite.id },
        data: { acceptedByUserId: partner.id },
      }),
    ).resolves.toBeDefined();
  });

  it("keeps invitationId unique across relationships", async () => {
    const owner = await createUser("Owner");
    const first = await createUser("First");
    const second = await createUser("Second");
    const invite = await createInviteForUser(owner.id, {});

    await db.partnerRelationship.create({
      data: { ownerId: owner.id, partnerId: first.id, invitationId: invite.invite.id },
    });

    const error = await db.partnerRelationship
      .create({
        data: {
          ownerId: owner.id,
          partnerId: second.id,
          invitationId: invite.invite.id,
        },
      })
      .catch((cause: unknown) => cause);
    expect((error as { code?: string }).code).toBe("P2002");
    expect(
      (error as { meta?: { target?: string[] } }).meta?.target,
    ).toEqual(["invitationId"]);
  });
});

describe("limit refusals roll the claim back", () => {
  it("does not burn the invite when the owner is already at the partner cap", async () => {
    const owner = await createUser("Owner");
    // Invite while one slot is still free, then fill the last slot: the invite
    // outlives the cap, and the accept must be refused without burning it.
    await fillActivePartners(owner.id, MAX_ACTIVE_PARTNERS_PER_OWNER - 1);
    const invite = await createInviteForUser(owner.id, { label: "Late" });
    const fifth = await createUser("Fifth");
    await linkDirectly(owner.id, fifth.id);
    const partner = await createUser("Late");

    await expect(
      acceptInviteAsPartner(partner.id, invite.token),
    ).rejects.toBeInstanceOf(InviteLimitError);

    const unclaimed = await db.partnerInvitation.findUniqueOrThrow({
      where: { id: invite.invite.id },
    });
    expect(unclaimed.acceptedAt).toBeNull();
    expect(unclaimed.acceptedByUserId).toBeNull();
    expect(
      await db.partnerRelationship.count({
        where: { ownerId: owner.id, revokedAt: null },
      }),
    ).toBe(MAX_ACTIVE_PARTNERS_PER_OWNER);

    // Freeing one slot makes the very same token usable.
    const first = await db.partnerRelationship.findFirstOrThrow({
      where: { ownerId: owner.id, revokedAt: null },
    });
    await db.partnerRelationship.update({
      where: { id: first.id },
      data: { revokedAt: new Date() },
    });

    await expect(
      acceptInviteAsPartner(partner.id, invite.token),
    ).resolves.toMatchObject({ ownerDisplayName: "Owner" });
    expect(
      await db.partnerRelationship.count({
        where: { ownerId: owner.id, revokedAt: null },
      }),
    ).toBe(MAX_ACTIVE_PARTNERS_PER_OWNER);
  });

  it("refuses to mint a link when the owner already has the cap of viewers", async () => {
    const owner = await createUser("Owner");
    await fillActivePartners(owner.id, MAX_ACTIVE_PARTNERS_PER_OWNER);

    await expect(createInviteForUser(owner.id, {})).rejects.toBeInstanceOf(
      InviteLimitError,
    );
    expect(
      await db.partnerInvitation.count({ where: { ownerId: owner.id } }),
    ).toBe(0);
  });
});

describe("the self-accept hint only reaches the owner", () => {
  it("distinguishes the owner's own dead link from a stranger's dead link", async () => {
    const owner = await createUser("Owner");
    const stranger = await createUser("Stranger");
    const invite = await createInviteForUser(owner.id, {});
    const expiresAt = new Date(invite.invite.expiresAt);

    // Owner learns "this is your own link", even after it expired.
    await expect(
      acceptInviteAsPartner(owner.id, invite.token, expiresAt),
    ).rejects.toBeInstanceOf(InviteSelfAcceptError);

    // A stranger sees the same generic answer as a token that never existed.
    await expect(
      acceptInviteAsPartner(stranger.id, invite.token, expiresAt),
    ).rejects.toBeInstanceOf(InviteUnavailableError);
    await expect(
      acceptInviteAsPartner(stranger.id, "z".repeat(43), expiresAt),
    ).rejects.toBeInstanceOf(InviteUnavailableError);
  });
});

describe("service layer is safe without the route's format check", () => {
  it.each([
    ["empty", ""],
    ["short", "short"],
    ["very long", "a".repeat(5_000)],
    ["unicode", "\u0430".repeat(43)],
    ["null byte", `${"a".repeat(42)}\u0000`],
  ])("rejects a %s token as unavailable", async (_name, token) => {
    const stranger = await createUser("Stranger");
    await expect(
      acceptInviteAsPartner(stranger.id, token),
    ).rejects.toBeInstanceOf(InviteUnavailableError);
  });

  it("only ever stores a sha-256 hash of the token", async () => {
    const owner = await createUser("Owner");
    const invite = await createInviteForUser(owner.id, {});
    const row = await db.partnerInvitation.findUniqueOrThrow({
      where: { id: invite.invite.id },
    });
    expect(row.tokenHash).toBe(hashInviteToken(invite.token));
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(invite.token);
  });
});

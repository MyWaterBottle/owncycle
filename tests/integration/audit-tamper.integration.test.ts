import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import {
  acceptInviteAsPartner,
  createInviteForUser,
} from "@/features/sharing/invites";
import {
  getPartnerDetailForViewer,
  getPartnerSummaryForViewer,
  updateSharingPreferencesForOwner,
} from "@/features/sharing/partner";
import {
  AUDIT_GENESIS_PREV_HASH,
  getAuditLogForOwner,
  verifyAuditChain,
} from "@/features/sharing/audit";

/**
 * Tamper-evidence probes run as a compromised database would: direct row edits
 * that never go through the service layer. Each case must break the chain at an
 * exact sequence, and `getAuditLogForOwner` must report the same verdict.
 */
let userCounter = 0;

async function createUser(label: string) {
  userCounter += 1;
  return db.user.create({
    data: {
      name: label,
      email: `tamper-${Date.now()}-${userCounter}@example.com`,
      emailVerified: true,
    },
  });
}

interface ChainFixture {
  ownerId: string;
  partnerId: string;
  relationshipId: string;
}

/** Four events: INVITE_ACCEPTED, PREFERENCES_UPDATED, VIEWED_SUMMARY, VIEWED_DETAIL. */
async function buildFourEventChain(): Promise<ChainFixture> {
  const owner = await createUser("Owner");
  const partner = await createUser("Partner");

  const invite = await createInviteForUser(owner.id, {});
  const accepted = await acceptInviteAsPartner(partner.id, invite.token);

  await updateSharingPreferencesForOwner(owner.id, accepted.id, {
    shareCycleTiming: true,
    shareDetailView: true,
    shareDetailDates: true,
  });
  await getPartnerSummaryForViewer(partner.id, accepted.id);
  await getPartnerDetailForViewer(partner.id, accepted.id);

  return { ownerId: owner.id, partnerId: partner.id, relationshipId: accepted.id };
}

async function rowsFor(ownerId: string) {
  return db.auditEvent.findMany({
    where: { ownerId },
    orderBy: { sequence: "asc" },
  });
}

async function rowAt(ownerId: string, sequence: number) {
  return db.auditEvent.findFirstOrThrow({ where: { ownerId, sequence } });
}

beforeEach(async () => {
  await db.user.deleteMany();
});

afterAll(async () => {
  await db.$disconnect();
});

describe("baseline chain", () => {
  it("stores four contiguous, verifiable events", async () => {
    const { ownerId } = await buildFourEventChain();

    const rows = await rowsFor(ownerId);
    expect(rows.map((row) => row.sequence)).toEqual([1, 2, 3, 4]);
    expect(rows[0].prevHash).toBe(AUDIT_GENESIS_PREV_HASH);
    expect(rows.every((row) => /^[0-9a-f]{64}$/.test(row.hash))).toBe(true);
    expect(rows.every((row) => /^[0-9a-f]{64}$/.test(row.prevHash) || row.prevHash === AUDIT_GENESIS_PREV_HASH)).toBe(true);

    const audit = await getAuditLogForOwner(ownerId);
    expect(audit.integrity).toEqual({
      valid: true,
      checkedCount: 4,
      brokenAtSequence: null,
      reason: null,
    });
  });
});

describe("direct SQL tampering is detected at the exact sequence", () => {
  it("(a) altered action on sequence 2", async () => {
    const { ownerId } = await buildFourEventChain();
    const target = await rowAt(ownerId, 2);

    await db.auditEvent.update({
      where: { id: target.id },
      data: { action: "INVITE_ACCEPTED" },
    });

    const rows = await rowsFor(ownerId);
    expect(verifyAuditChain(rows)).toMatchObject({
      valid: false,
      brokenAtSequence: 2,
      checkedCount: 1,
    });

    const audit = await getAuditLogForOwner(ownerId);
    expect(audit.integrity.valid).toBe(false);
    expect(audit.integrity.brokenAtSequence).toBe(2);
    expect(audit.integrity.reason).toContain("hash does not match");
  });

  it("(b) altered actorId on sequence 3", async () => {
    const { ownerId } = await buildFourEventChain();
    const target = await rowAt(ownerId, 3);

    await db.auditEvent.update({
      where: { id: target.id },
      data: { actorId: ownerId },
    });

    const rows = await rowsFor(ownerId);
    expect(verifyAuditChain(rows)).toMatchObject({
      valid: false,
      brokenAtSequence: 3,
      checkedCount: 2,
    });

    const audit = await getAuditLogForOwner(ownerId);
    expect(audit.integrity.brokenAtSequence).toBe(3);
    expect(audit.integrity.reason).toContain("hash does not match");
  });

  it("(c) createdAt shifted by exactly one millisecond on sequence 2", async () => {
    const { ownerId } = await buildFourEventChain();
    const target = await rowAt(ownerId, 2);

    await db.auditEvent.update({
      where: { id: target.id },
      data: { createdAt: new Date(target.createdAt.getTime() + 1) },
    });

    const reread = await rowAt(ownerId, 2);
    expect(reread.createdAt.getTime()).toBe(target.createdAt.getTime() + 1);

    const rows = await rowsFor(ownerId);
    expect(verifyAuditChain(rows)).toMatchObject({
      valid: false,
      brokenAtSequence: 2,
    });

    const audit = await getAuditLogForOwner(ownerId);
    expect(audit.integrity.valid).toBe(false);
    expect(audit.integrity.brokenAtSequence).toBe(2);
    expect(audit.integrity.reason).toContain("hash does not match");
  });

  it("(d) middle row deleted (sequence 2 of 4)", async () => {
    const { ownerId } = await buildFourEventChain();
    const target = await rowAt(ownerId, 2);

    await db.auditEvent.delete({ where: { id: target.id } });

    const rows = await rowsFor(ownerId);
    expect(rows.map((row) => row.sequence)).toEqual([1, 3, 4]);
    expect(verifyAuditChain(rows)).toMatchObject({
      valid: false,
      brokenAtSequence: 3,
      checkedCount: 1,
    });

    const audit = await getAuditLogForOwner(ownerId);
    expect(audit.integrity.valid).toBe(false);
    expect(audit.integrity.brokenAtSequence).toBe(3);
    expect(audit.integrity.reason).toContain("sequence number is missing");
    // The newest page is still returned, but the verdict is not rewritten.
    expect(audit.totalCount).toBe(3);
  });

  it("(e) prevHash swapped on sequence 3", async () => {
    const { ownerId } = await buildFourEventChain();
    const target = await rowAt(ownerId, 3);

    // GENESIS is a legal literal for the CHECK constraint, so only the link
    // comparison can catch this.
    await db.auditEvent.update({
      where: { id: target.id },
      data: { prevHash: AUDIT_GENESIS_PREV_HASH },
    });

    const rows = await rowsFor(ownerId);
    expect(verifyAuditChain(rows)).toMatchObject({
      valid: false,
      brokenAtSequence: 3,
    });

    const audit = await getAuditLogForOwner(ownerId);
    expect(audit.integrity.valid).toBe(false);
    expect(audit.integrity.brokenAtSequence).toBe(3);
    expect(audit.integrity.reason).toContain("previous hash");
  });

  it("detects tampering with the oldest row, not only the newest", async () => {
    const { ownerId } = await buildFourEventChain();
    const target = await rowAt(ownerId, 1);

    await db.auditEvent.update({
      where: { id: target.id },
      data: { relationshipId: null },
    });

    const audit = await getAuditLogForOwner(ownerId);
    expect(audit.integrity.valid).toBe(false);
    expect(audit.integrity.brokenAtSequence).toBe(1);
  });
});

describe("database-level CHECK constraints", () => {
  it("declares the three AuditEvent CHECK constraints and the sequence index", async () => {
    const constraints = await db.$queryRaw<
      Array<{ conname: string; definition: string }>
    >`
      SELECT c.conname AS conname, pg_get_constraintdef(c.oid) AS definition
      FROM pg_constraint c
      WHERE c.conrelid = '"AuditEvent"'::regclass AND c.contype = 'c'
      ORDER BY c.conname
    `;

    const byName = new Map(
      constraints.map((row) => [row.conname, row.definition]),
    );

    expect([...byName.keys()].sort()).toEqual([
      "AuditEvent_hash_format",
      "AuditEvent_prevHash_format",
      "AuditEvent_sequence_positive",
    ]);
    expect(byName.get("AuditEvent_sequence_positive")).toContain(">= 1");
    expect(byName.get("AuditEvent_hash_format")).toContain("[0-9a-f]{64}");
    expect(byName.get("AuditEvent_prevHash_format")).toContain("GENESIS");

    const indexes = await db.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname FROM pg_indexes WHERE tablename = 'AuditEvent'
    `;
    expect(indexes.map((row) => row.indexname)).toContain(
      "AuditEvent_ownerId_sequence_key",
    );
  });

  it.each<[string, { sequence: number; hash: string; prevHash: string }, RegExp]>([
    [
      "sequence 0",
      { sequence: 0, hash: "a".repeat(64), prevHash: AUDIT_GENESIS_PREV_HASH },
      /AuditEvent_sequence_positive|23514/,
    ],
    [
      "negative sequence",
      { sequence: -1, hash: "a".repeat(64), prevHash: AUDIT_GENESIS_PREV_HASH },
      /AuditEvent_sequence_positive|23514/,
    ],
    [
      "uppercase hex hash",
      {
        sequence: 90,
        hash: "A".repeat(64),
        prevHash: AUDIT_GENESIS_PREV_HASH,
      },
      /AuditEvent_hash_format|23514/,
    ],
    [
      "hash one character short",
      {
        sequence: 91,
        hash: "a".repeat(63),
        prevHash: AUDIT_GENESIS_PREV_HASH,
      },
      /AuditEvent_hash_format|23514/,
    ],
    [
      "hash with non-hex characters",
      {
        sequence: 92,
        hash: "g".repeat(64),
        prevHash: AUDIT_GENESIS_PREV_HASH,
      },
      /AuditEvent_hash_format|23514/,
    ],
    [
      "empty hash",
      { sequence: 93, hash: "", prevHash: AUDIT_GENESIS_PREV_HASH },
      /AuditEvent_hash_format|23514/,
    ],
    [
      "lowercase genesis prevHash",
      { sequence: 94, hash: "a".repeat(64), prevHash: "genesis" },
      /AuditEvent_prevHash_format|23514/,
    ],
    [
      "short numeric prevHash",
      { sequence: 95, hash: "a".repeat(64), prevHash: "deadbeef" },
      /AuditEvent_prevHash_format|23514/,
    ],
  ])("rejects %s", async (_label, values, pattern) => {
    const owner = await createUser("Owner");

    await expect(
      db.auditEvent.create({
        data: {
          ownerId: owner.id,
          actorId: owner.id,
          relationshipId: null,
          action: "PARTNER_VIEWED_SUMMARY",
          ...values,
        },
      }),
    ).rejects.toThrow(pattern);

    expect(await db.auditEvent.count({ where: { ownerId: owner.id } })).toBe(0);
  });

  it("rejects a duplicate (ownerId, sequence) pair", async () => {
    const { ownerId } = await buildFourEventChain();
    const first = await rowAt(ownerId, 1);

    const failure = await db.auditEvent
      .create({
        data: {
          ownerId,
          actorId: ownerId,
          relationshipId: null,
          action: "PARTNER_VIEWED_SUMMARY",
          sequence: 1,
          prevHash: first.prevHash,
          hash: "a".repeat(64),
        },
      })
      .then(
        () => null,
        (error: unknown) => error,
      );

    const record = (failure ?? {}) as { code?: string; message?: string };
    expect(failure).not.toBeNull();
    expect(
      record.code === "P2002" ||
        /Unique constraint failed|AuditEvent_ownerId_sequence_key|23505/.test(
          record.message ?? "",
        ),
    ).toBe(true);

    expect(await db.auditEvent.count({ where: { ownerId, sequence: 1 } })).toBe(
      1,
    );
  });

  it("accepts a well-formed row so the constraints are not over-broad", async () => {
    const owner = await createUser("Owner");

    await expect(
      db.auditEvent.create({
        data: {
          ownerId: owner.id,
          actorId: owner.id,
          relationshipId: null,
          action: "PARTNER_VIEWED_SUMMARY",
          sequence: 1,
          prevHash: AUDIT_GENESIS_PREV_HASH,
          hash: "a".repeat(64),
        },
      }),
    ).resolves.toBeTruthy();
  });
});

import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { encryptPrivateNote } from "@/lib/encryption";
import {
  acceptInviteAsPartner,
  createInviteForUser,
} from "@/features/sharing/invites";
import {
  getPartnerDetailForViewer,
  getPartnerSummaryForViewer,
  PartnerAccessDeniedError,
  PartnerDetailDisabledError,
  PartnerRelationshipNotFoundError,
  revokePartnerForOwner,
  updateSharingPreferencesForOwner,
} from "@/features/sharing/partner";
import { getAuditLogForOwner, verifyAuditChain } from "@/features/sharing/audit";

let userCounter = 0;

async function createUser(label: string) {
  userCounter += 1;
  return db.user.create({
    data: {
      name: label,
      email: `partner-${Date.now()}-${userCounter}@example.com`,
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

interface SyntheticPeriod {
  startDate: string;
  endDate?: string | null;
  days?: Array<{ date: string; flowLevel: "NO_FLOW" | "LIGHT" | "MEDIUM" | "HEAVY" }>;
  privateNote?: string;
}

function utcDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

async function createPeriod(
  userId: string,
  input: SyntheticPeriod,
): Promise<string> {
  const periodId = randomUUID();
  const privateNoteEncrypted = input.privateNote
    ? await encryptPrivateNote(db, userId, periodId, input.privateNote)
    : null;

  await db.period.create({
    data: {
      id: periodId,
      userId,
      startDate: utcDate(input.startDate),
      endDate: input.endDate ? utcDate(input.endDate) : null,
      privateNoteEncrypted,
      days: {
        create: (input.days ?? []).map((day) => ({
          date: utcDate(day.date),
          flowLevel: day.flowLevel,
        })),
      },
    },
  });

  return periodId;
}

const PRIVATE_NOTE = "synthetic-private-note-placeholder";

/** Four synthetic cycles, the newest still ongoing, with one heavy day each. */
async function seedCycles(userId: string): Promise<void> {
  await createPeriod(userId, {
    startDate: "2026-09-01",
    endDate: "2026-09-05",
    days: [{ date: "2026-09-02", flowLevel: "LIGHT" }],
  });
  await createPeriod(userId, {
    startDate: "2026-10-01",
    endDate: "2026-10-05",
    days: [{ date: "2026-10-02", flowLevel: "MEDIUM" }],
  });
  await createPeriod(userId, {
    startDate: "2026-11-01",
    endDate: "2026-11-05",
    days: [{ date: "2026-11-02", flowLevel: "HEAVY" }],
  });
  await createPeriod(userId, {
    startDate: "2026-12-01",
    endDate: null,
    days: [
      { date: "2026-12-02", flowLevel: "HEAVY" },
      { date: "2026-12-03", flowLevel: "LIGHT" },
    ],
    privateNote: PRIVATE_NOTE,
  });
}

const ALL_SHARING_ON = {
  shareCycleTiming: true,
  shareHeavyFlowHeadsUp: true,
  shareDetailView: true,
  shareDetailDates: true,
  shareDetailFlow: true,
} as const;

beforeEach(async () => {
  // Cascade covers relationships, preferences, periods and audit events.
  await db.user.deleteMany();
});

afterAll(async () => {
  await db.$disconnect();
});

describe("allowed sharing matrix", () => {
  it("lets the owner turn every toggle on and keeps them per viewer", async () => {
    const owner = await createUser("Owner");
    const first = await createUser("First viewer");
    const second = await createUser("Second viewer");
    const firstRelationship = await linkUsers(owner, first);
    await linkUsers(owner, second);

    const updated = await updateSharingPreferencesForOwner(
      owner.id,
      firstRelationship,
      ALL_SHARING_ON,
    );
    expect(updated).toEqual(ALL_SHARING_ON);

    const stored = await db.sharingPreferences.findUniqueOrThrow({
      where: { relationshipId: firstRelationship },
    });
    expect(stored.shareCycleTiming).toBe(true);
    expect(stored.shareDetailFlow).toBe(true);

    // The other viewer's row is untouched: consent is per viewer.
    const secondRow = await db.sharingPreferences.findFirstOrThrow({
      where: { relationship: { ownerId: owner.id, partnerId: second.id } },
    });
    expect(secondRow.shareCycleTiming).toBe(false);
    expect(secondRow.shareDetailFlow).toBe(false);
  });

  it("returns only the derived signals the owner enabled", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);
    await seedCycles(owner.id);

    const defaultSummary = await getPartnerSummaryForViewer(
      partner.id,
      relationshipId,
    );
    expect(defaultSummary.nothingShared).toBe(true);
    expect(defaultSummary.detailAvailable).toBe(false);
    expect(defaultSummary).not.toHaveProperty("cycleTiming");
    expect(defaultSummary).not.toHaveProperty("heavyFlowHeadsUp");

    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareCycleTiming: true,
      shareHeavyFlowHeadsUp: true,
    });

    const summary = await getPartnerSummaryForViewer(
      partner.id,
      relationshipId,
    );

    expect(summary.nothingShared).toBe(false);
    expect(summary.detailAvailable).toBe(false);
    expect(summary.ownerDisplayName).toBe("Owner");
    expect(summary.cycleTiming?.inPeriod).toBe(true);
    expect(summary.cycleTiming?.estimate).toEqual({
      windowStartDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      windowEndDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      basedOnCycles: 3,
    });
    expect(summary.heavyFlowHeadsUp).toEqual({ status: "flagged" });

    // Only the derived projection ships: no period row, id, raw date or gap flag
    // may ride along inside the summary.
    expect(Object.keys(summary).sort()).toEqual([
      "cycleTiming",
      "detailAvailable",
      "heavyFlowHeadsUp",
      "nothingShared",
      "ownerDisplayName",
      "relationshipId",
    ]);
    expect(Object.keys(summary.cycleTiming?.estimate ?? {}).sort()).toEqual([
      "basedOnCycles",
      "windowEndDate",
      "windowStartDate",
    ]);
    const payload = JSON.stringify(summary);
    expect(payload).not.toContain("includeLongGap");
    expect(payload).not.toContain("periodId");
    expect(payload).not.toContain('"startDate"');
    expect(payload).not.toContain('"endDate"');
    expect(payload).not.toContain('"days"');
  });

  it("returns the detailed view with exactly the enabled fields", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);
    await seedCycles(owner.id);

    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareDetailView: true,
      shareDetailDates: true,
      shareDetailFlow: true,
    });

    const both = await getPartnerDetailForViewer(partner.id, relationshipId);
    expect(both.fields).toEqual({ dates: true, flow: true });
    expect(both.periods).toHaveLength(4);
    expect(both.periods[0]).toEqual({
      startDate: "2026-12-01",
      endDate: null,
      days: [
        { date: "2026-12-02", flowLevel: "HEAVY" },
        { date: "2026-12-03", flowLevel: "LIGHT" },
      ],
    });

    const serialized = JSON.stringify(both);
    expect(serialized).not.toContain(PRIVATE_NOTE);
    expect(serialized).not.toContain("privateNote");
    expect(serialized).not.toContain("includeLongGap");

    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareDetailFlow: false,
    });
    const datesOnly = await getPartnerDetailForViewer(
      partner.id,
      relationshipId,
    );
    expect(datesOnly.fields).toEqual({ dates: true, flow: false });
    expect(datesOnly.periods[0]).toEqual({
      startDate: "2026-12-01",
      endDate: null,
    });
    expect(datesOnly.periods[0]).not.toHaveProperty("days");
  });

  it("shares flow levels without leaking a single calendar date", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);
    await seedCycles(owner.id);

    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareDetailView: true,
      shareDetailFlow: true,
    });

    const detail = await getPartnerDetailForViewer(partner.id, relationshipId);
    expect(detail.fields).toEqual({ dates: false, flow: true });
    expect(detail.periods[0]).toEqual({
      days: [{ flowLevel: "HEAVY" }, { flowLevel: "LIGHT" }],
    });

    const payload = JSON.stringify(detail);
    expect(payload).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(payload).not.toContain('"startDate"');
    expect(payload).not.toContain('"endDate"');
    expect(payload).not.toContain('"date"');
    // No relative-timing side channel either: no day number, no offset.
    expect(payload).not.toContain("dayNumber");
    expect(payload).not.toContain("dayOffset");
  });
});

describe("denied sharing matrix", () => {
  it("rejects a stranger with zero owner or cycle information", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const stranger = await createUser("Stranger");
    const relationshipId = await linkUsers(owner, partner);
    await seedCycles(owner.id);
    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareCycleTiming: true,
    });

    await expect(
      getPartnerSummaryForViewer(stranger.id, relationshipId),
    ).rejects.toBeInstanceOf(PartnerAccessDeniedError);
    await expect(
      getPartnerDetailForViewer(stranger.id, relationshipId),
    ).rejects.toBeInstanceOf(PartnerAccessDeniedError);

    // A refused request must not append anything to the owner's chain.
    const audit = await getAuditLogForOwner(owner.id);
    expect(
      audit.events.some((event) => event.action === "PARTNER_VIEWED_SUMMARY"),
    ).toBe(false);
  });

  it("blocks a revoked partner on the very next request", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);
    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareCycleTiming: true,
    });

    await expect(
      getPartnerSummaryForViewer(partner.id, relationshipId),
    ).resolves.toMatchObject({ relationshipId });

    await revokePartnerForOwner(owner.id, relationshipId);

    await expect(
      getPartnerSummaryForViewer(partner.id, relationshipId),
    ).rejects.toBeInstanceOf(PartnerAccessDeniedError);
    await expect(
      getPartnerDetailForViewer(partner.id, relationshipId),
    ).rejects.toBeInstanceOf(PartnerAccessDeniedError);
  });

  it("refuses to edit or revoke another owner's relationship", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const intruder = await createUser("Intruder");
    const relationshipId = await linkUsers(owner, partner);

    await expect(
      updateSharingPreferencesForOwner(intruder.id, relationshipId, {
        shareCycleTiming: true,
      }),
    ).rejects.toBeInstanceOf(PartnerRelationshipNotFoundError);

    await expect(
      revokePartnerForOwner(intruder.id, relationshipId),
    ).rejects.toBeInstanceOf(PartnerRelationshipNotFoundError);

    const relationship = await db.partnerRelationship.findUniqueOrThrow({
      where: { id: relationshipId },
    });
    expect(relationship.revokedAt).toBeNull();

    const preferences = await db.sharingPreferences.findUniqueOrThrow({
      where: { relationshipId },
    });
    expect(preferences.shareCycleTiming).toBe(false);
  });

  it("refuses further owner edits after a revoke", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);
    await revokePartnerForOwner(owner.id, relationshipId);

    await expect(
      updateSharingPreferencesForOwner(owner.id, relationshipId, {
        shareCycleTiming: true,
      }),
    ).rejects.toBeInstanceOf(PartnerRelationshipNotFoundError);
    await expect(
      revokePartnerForOwner(owner.id, relationshipId),
    ).rejects.toBeInstanceOf(PartnerRelationshipNotFoundError);
  });

  it("rejects the detailed view unless the master and a field are on", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);
    await seedCycles(owner.id);

    // Default OFF.
    await expect(
      getPartnerDetailForViewer(partner.id, relationshipId),
    ).rejects.toBeInstanceOf(PartnerDetailDisabledError);

    // Master on, both fields off.
    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareDetailView: true,
    });
    await expect(
      getPartnerDetailForViewer(partner.id, relationshipId),
    ).rejects.toBeInstanceOf(PartnerDetailDisabledError);

    // Field on, master off.
    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareDetailView: false,
      shareDetailDates: true,
    });
    await expect(
      getPartnerDetailForViewer(partner.id, relationshipId),
    ).rejects.toBeInstanceOf(PartnerDetailDisabledError);

    // A refused detail request is not a view: no PARTNER_VIEWED_DETAIL row.
    const audit = await getAuditLogForOwner(owner.id);
    expect(
      audit.events.some((event) => event.action === "PARTNER_VIEWED_DETAIL"),
    ).toBe(false);
  });
});

describe("hash-chained audit log", () => {
  it("chains accept, preference update, summary, detail and revoke", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);
    await seedCycles(owner.id);

    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareCycleTiming: true,
      shareDetailView: true,
      shareDetailDates: true,
    });
    await getPartnerSummaryForViewer(partner.id, relationshipId);
    await getPartnerDetailForViewer(partner.id, relationshipId);
    await revokePartnerForOwner(owner.id, relationshipId);

    const rows = await db.auditEvent.findMany({
      where: { ownerId: owner.id },
      orderBy: { sequence: "asc" },
    });

    expect(rows.map((row) => row.sequence)).toEqual([1, 2, 3, 4, 5]);
    expect(rows.map((row) => row.action)).toEqual([
      "INVITE_ACCEPTED",
      "PREFERENCES_UPDATED",
      "PARTNER_VIEWED_SUMMARY",
      "PARTNER_VIEWED_DETAIL",
      "PARTNER_REVOKED",
    ]);
    expect(rows[0].prevHash).toBe("GENESIS");
    expect(rows.every((row) => /^[0-9a-f]{64}$/.test(row.hash))).toBe(true);
    expect(verifyAuditChain(rows).valid).toBe(true);

    // No health data may live in an audit row.
    const dump = JSON.stringify(rows);
    expect(dump).not.toContain(PRIVATE_NOTE);
    expect(dump).not.toContain("flowLevel");
    expect(dump).not.toContain("startDate");

    const audit = await getAuditLogForOwner(owner.id);
    expect(audit.integrity).toEqual({
      valid: true,
      checkedCount: 5,
      brokenAtSequence: null,
      reason: null,
    });
    expect(audit.totalCount).toBe(5);
    expect(audit.events.map((event) => event.sequence)).toEqual([
      5, 4, 3, 2, 1,
    ]);
    expect(audit.events[0]).toMatchObject({
      action: "PARTNER_REVOKED",
      actorRole: "owner",
    });
    expect(
      audit.events.find((event) => event.action === "PARTNER_VIEWED_SUMMARY"),
    ).toMatchObject({
      actorRole: "partner",
      actorDisplayName: "Partner",
    });
  });

  it("reports the exact sequence of a tampered event", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);
    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareCycleTiming: true,
    });
    await getPartnerSummaryForViewer(partner.id, relationshipId);

    const target = await db.auditEvent.findFirstOrThrow({
      where: { ownerId: owner.id, sequence: 2 },
    });
    expect(target.action).toBe("PREFERENCES_UPDATED");

    // Directly rewrite history, the way a compromised database would.
    await db.auditEvent.update({
      where: { id: target.id },
      data: { action: "INVITE_ACCEPTED" },
    });

    const audit = await getAuditLogForOwner(owner.id);
    expect(audit.integrity.valid).toBe(false);
    expect(audit.integrity.brokenAtSequence).toBe(2);
    expect(audit.integrity.reason).toContain("hash does not match");
  });

  it("rejects a malformed row at the database layer", async () => {
    const owner = await createUser("Owner");

    await expect(
      db.auditEvent.create({
        data: {
          ownerId: owner.id,
          actorId: owner.id,
          action: "PARTNER_VIEWED_SUMMARY",
          sequence: 0,
          prevHash: "GENESIS",
          hash: "a".repeat(64),
        },
      }),
    ).rejects.toThrow(/AuditEvent_sequence_positive|23514/);

    await expect(
      db.auditEvent.create({
        data: {
          ownerId: owner.id,
          actorId: owner.id,
          action: "PARTNER_VIEWED_SUMMARY",
          sequence: 1,
          prevHash: "GENESIS",
          hash: "not-a-hash",
        },
      }),
    ).rejects.toThrow(/AuditEvent_hash_format|23514/);
  });

  it("serializes concurrent partner reads into one unbroken chain", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);
    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareCycleTiming: true,
    });

    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        getPartnerSummaryForViewer(partner.id, relationshipId),
      ),
    );
    expect(results).toHaveLength(4);

    const rows = await db.auditEvent.findMany({
      where: { ownerId: owner.id },
      orderBy: { sequence: "asc" },
    });

    // 1 accept + 1 preference update + 4 views, no fork and no duplicate.
    expect(rows.map((row) => row.sequence)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(
      rows.filter((row) => row.action === "PARTNER_VIEWED_SUMMARY"),
    ).toHaveLength(4);
    expect(verifyAuditChain(rows).valid).toBe(true);

    const audit = await getAuditLogForOwner(owner.id);
    expect(audit.integrity.valid).toBe(true);
    expect(audit.integrity.checkedCount).toBe(6);
  });

  it("never logs a summary view after the revoke that ended the link", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);
    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareCycleTiming: true,
    });

    const results = await Promise.allSettled([
      revokePartnerForOwner(owner.id, relationshipId),
      getPartnerSummaryForViewer(partner.id, relationshipId),
    ]);

    expect(results[0].status).toBe("fulfilled");
    if (results[1].status === "rejected") {
      expect(results[1].reason).toBeInstanceOf(PartnerAccessDeniedError);
    }

    const rows = await db.auditEvent.findMany({
      where: { ownerId: owner.id },
      orderBy: { sequence: "asc" },
    });
    const revoked = rows.find((row) => row.action === "PARTNER_REVOKED");
    expect(revoked).toBeDefined();

    const viewsAfterRevoke = rows.filter(
      (row) =>
        row.action === "PARTNER_VIEWED_SUMMARY" &&
        row.sequence > (revoked?.sequence ?? 0),
    );
    expect(viewsAfterRevoke).toHaveLength(0);
    expect(verifyAuditChain(rows).valid).toBe(true);

    // The relationship really is revoked, whatever order the race resolved in.
    const relationship = await db.partnerRelationship.findUniqueOrThrow({
      where: { id: relationshipId },
    });
    expect(relationship.revokedAt).not.toBeNull();
  });
});

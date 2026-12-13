import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { FlowLevel } from "@prisma/client";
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
import {
  getAuditLogForOwner,
  MAX_AUDIT_EVENTS_RETURNED,
  verifyAuditChain,
} from "@/features/sharing/audit";
import { relationshipIdParamSchema } from "@/features/sharing/partner-schemas";
import { addIsoDays } from "@/features/cycles/dates";

let userCounter = 0;

async function createUser(label: string) {
  userCounter += 1;
  return db.user.create({
    data: {
      name: label,
      email: `boundaries-${Date.now()}-${userCounter}@example.com`,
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

interface SyntheticDay {
  date: string;
  flowLevel: FlowLevel | null;
}

interface SyntheticPeriod {
  startDate: string;
  endDate?: string | null;
  includeLongGap?: boolean;
  privateNote?: string;
  days?: SyntheticDay[];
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
      includeLongGap: input.includeLongGap ?? false,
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

const PRIVATE_NOTE = "synthetic-private-note-must-never-cross-over";

const ALL_SHARING_ON = {
  shareCycleTiming: true,
  shareHeavyFlowHeadsUp: true,
  shareDetailView: true,
  shareDetailDates: true,
  shareDetailFlow: true,
} as const;

interface RichSeed {
  owner: { id: string; email: string };
  partner: { id: string; email: string };
  relationshipId: string;
  notePeriodId: string;
  noteCiphertext: string;
  periodIds: string[];
}

/**
 * Owner data built to maximise leak surface:
 * - one encrypted owner-only note,
 * - `includeLongGap: true` plus a *second* un-overridden long gap (so the
 *   estimator's internal `excludedLongGaps`/`overriddenLongGaps` lists exist),
 * - an ongoing period whose days cover every flow level, `null` (default
 *   "had flow"), and a non-contiguous multi-day gap.
 *
 * Timeline (no overlap, one open period, so the DB exclusion constraint holds):
 *   2026-06-01..06-05  closed, gap of 106 days follows
 *   2026-09-15..09-19  closed, gap of 77 days follows
 *   2026-12-01..open   ongoing, includeLongGap: true, carries the note
 */
async function seedRichOwner(): Promise<RichSeed> {
  const owner = await createUser("Owner");
  const partner = await createUser("Partner");
  const relationshipId = await linkUsers(owner, partner);

  const first = await createPeriod(owner.id, {
    startDate: "2026-06-01",
    endDate: "2026-06-05",
    days: [{ date: "2026-06-02", flowLevel: "HEAVY" }],
  });
  const second = await createPeriod(owner.id, {
    startDate: "2026-09-15",
    endDate: "2026-09-19",
  });
  const notePeriodId = await createPeriod(owner.id, {
    startDate: "2026-12-01",
    endDate: null,
    includeLongGap: true,
    privateNote: PRIVATE_NOTE,
    days: [
      { date: "2026-12-01", flowLevel: "LIGHT" },
      { date: "2026-12-02", flowLevel: null },
      { date: "2026-12-03", flowLevel: "NO_FLOW" },
      { date: "2026-12-04", flowLevel: "HEAVY" },
      { date: "2026-12-09", flowLevel: "MEDIUM" },
    ],
  });

  const stored = await db.period.findUniqueOrThrow({
    where: { id: notePeriodId },
    select: { privateNoteEncrypted: true },
  });
  if (!stored.privateNoteEncrypted) {
    throw new Error("fixture lost its ciphertext");
  }

  return {
    owner,
    partner,
    relationshipId,
    notePeriodId,
    noteCiphertext: stored.privateNoteEncrypted,
    periodIds: [first, second, notePeriodId],
  };
}

beforeEach(async () => {
  await db.user.deleteMany();
});

afterAll(async () => {
  await db.$disconnect();
});

describe("IDOR: holding a relationship id never grants the missing role", () => {
  it("denies the owner reading their own relationship id as a partner", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);
    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareCycleTiming: true,
    });

    await expect(
      getPartnerSummaryForViewer(owner.id, relationshipId),
    ).rejects.toBeInstanceOf(PartnerAccessDeniedError);
    await expect(
      getPartnerDetailForViewer(owner.id, relationshipId),
    ).rejects.toBeInstanceOf(PartnerAccessDeniedError);

    // A refused read is not a view: nothing may be appended to the chain.
    expect(
      await db.auditEvent.count({
        where: {
          ownerId: owner.id,
          action: { in: ["PARTNER_VIEWED_SUMMARY", "PARTNER_VIEWED_DETAIL"] },
        },
      }),
    ).toBe(0);
  });

  it("denies the partner editing the relationship and leaves preferences intact", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);

    await expect(
      updateSharingPreferencesForOwner(partner.id, relationshipId, {
        shareCycleTiming: true,
        shareDetailView: true,
        shareDetailDates: true,
      }),
    ).rejects.toBeInstanceOf(PartnerRelationshipNotFoundError);

    const preferences = await db.sharingPreferences.findUniqueOrThrow({
      where: { relationshipId },
    });
    expect(preferences).toMatchObject({
      shareCycleTiming: false,
      shareHeavyFlowHeadsUp: false,
      shareDetailView: false,
      shareDetailDates: false,
      shareDetailFlow: false,
    });

    const relationship = await db.partnerRelationship.findUniqueOrThrow({
      where: { id: relationshipId },
    });
    expect(relationship.revokedAt).toBeNull();
    expect(
      await db.auditEvent.count({
        where: { ownerId: owner.id, action: "PREFERENCES_UPDATED" },
      }),
    ).toBe(0);
  });

  it("denies the partner revoking the relationship and keeps the link alive", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);
    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareCycleTiming: true,
    });

    await expect(
      revokePartnerForOwner(partner.id, relationshipId),
    ).rejects.toBeInstanceOf(PartnerRelationshipNotFoundError);

    const relationship = await db.partnerRelationship.findUniqueOrThrow({
      where: { id: relationshipId },
    });
    expect(relationship.revokedAt).toBeNull();
    expect(
      await db.auditEvent.count({
        where: { ownerId: owner.id, action: "PARTNER_REVOKED" },
      }),
    ).toBe(0);

    // The link still works for its actual partner.
    await expect(
      getPartnerSummaryForViewer(partner.id, relationshipId),
    ).resolves.toMatchObject({ relationshipId });
  });

  it("denies partner A reading partner B's relationship under the same owner", async () => {
    const owner = await createUser("Owner");
    const partnerA = await createUser("Partner A");
    const partnerB = await createUser("Partner B");
    await linkUsers(owner, partnerA);
    const relationshipB = await linkUsers(owner, partnerB);

    await updateSharingPreferencesForOwner(owner.id, relationshipB, {
      shareCycleTiming: true,
      shareDetailView: true,
      shareDetailDates: true,
    });

    await expect(
      getPartnerSummaryForViewer(partnerA.id, relationshipB),
    ).rejects.toBeInstanceOf(PartnerAccessDeniedError);
    await expect(
      getPartnerDetailForViewer(partnerA.id, relationshipB),
    ).rejects.toBeInstanceOf(PartnerAccessDeniedError);

    // Partner B, the correct viewer, is unaffected.
    await expect(
      getPartnerSummaryForViewer(partnerB.id, relationshipB),
    ).resolves.toMatchObject({ relationshipId: relationshipB });
  });

  it("resolves an uppercase id after normalization on every service path", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);

    const normalized = relationshipIdParamSchema.parse(
      relationshipId.toUpperCase(),
    );
    expect(normalized).toBe(relationshipId);

    await updateSharingPreferencesForOwner(owner.id, normalized, {
      shareDetailView: true,
      shareDetailFlow: true,
    });
    await expect(
      getPartnerSummaryForViewer(partner.id, normalized),
    ).resolves.toMatchObject({ relationshipId });
    await expect(
      getPartnerDetailForViewer(partner.id, normalized),
    ).resolves.toMatchObject({ relationshipId });
    await revokePartnerForOwner(owner.id, normalized);

    const relationship = await db.partnerRelationship.findUniqueOrThrow({
      where: { id: relationshipId },
    });
    expect(relationship.revokedAt).not.toBeNull();
  });
});

describe("audit chain isolation between owner and partner", () => {
  it("gives a partner their own (empty) chain, never the linked owner's events", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);
    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareCycleTiming: true,
    });
    await getPartnerSummaryForViewer(partner.id, relationshipId);

    const ownerAudit = await getAuditLogForOwner(owner.id);
    expect(ownerAudit.totalCount).toBeGreaterThanOrEqual(3);

    const partnerAudit = await getAuditLogForOwner(partner.id);
    expect(partnerAudit.events).toEqual([]);
    expect(partnerAudit.totalCount).toBe(0);
    expect(partnerAudit.integrity).toEqual({
      valid: true,
      checkedCount: 0,
      brokenAtSequence: null,
      reason: null,
    });

    const payload = JSON.stringify(partnerAudit);
    expect(payload).not.toContain(relationshipId);
    expect(payload).not.toContain(owner.id);
    expect(payload).not.toContain("PARTNER_VIEWED_SUMMARY");
  });

  it("shows only a user's own chain when they are both an owner and a partner", async () => {
    const ownerA = await createUser("Owner A");
    const ownerB = await createUser("Owner B");
    const viewer = await createUser("Viewer");
    const relationshipWithA = await linkUsers(ownerA, viewer);
    await linkUsers(ownerB, viewer);
    await updateSharingPreferencesForOwner(ownerA.id, relationshipWithA, {
      shareCycleTiming: true,
    });
    await getPartnerSummaryForViewer(viewer.id, relationshipWithA);

    const ownRelationship = await linkUsers(viewer, ownerB);

    const audit = await getAuditLogForOwner(viewer.id);
    expect(audit.integrity.valid).toBe(true);
    expect(
      audit.events.every((event) => event.action === "INVITE_ACCEPTED"),
    ).toBe(true);

    const payload = JSON.stringify(audit);
    expect(payload).not.toContain(relationshipWithA);
    expect(payload).not.toContain("PARTNER_VIEWED_SUMMARY");
    expect(
      await db.auditEvent.count({ where: { ownerId: viewer.id } }),
    ).toBe(
      audit.totalCount,
    );
    expect(ownRelationship).not.toBe(relationshipWithA);
  });
});

describe("zero leak with every toggle enabled", () => {
  it("never serializes the note, its ciphertext, gap bookkeeping or row ids", async () => {
    const seed = await seedRichOwner();
    await updateSharingPreferencesForOwner(
      seed.owner.id,
      seed.relationshipId,
      ALL_SHARING_ON,
    );

    const summary = await getPartnerSummaryForViewer(
      seed.partner.id,
      seed.relationshipId,
    );
    const detail = await getPartnerDetailForViewer(
      seed.partner.id,
      seed.relationshipId,
    );

    const forbidden = [
      PRIVATE_NOTE,
      seed.noteCiphertext,
      seed.noteCiphertext.slice(0, 24),
      "v1:",
      "privateNote",
      "privateNoteEncrypted",
      "hasPrivateNote",
      "includeLongGap",
      "excludedLongGaps",
      "overriddenLongGaps",
      "periodId",
      seed.owner.email,
      seed.partner.email,
      ...seed.periodIds,
    ];

    for (const payload of [JSON.stringify(summary), JSON.stringify(detail)]) {
      for (const needle of forbidden) {
        expect(payload).not.toContain(needle);
      }
    }
  });

  it("keeps the summary a strict derived projection", async () => {
    const seed = await seedRichOwner();
    await updateSharingPreferencesForOwner(
      seed.owner.id,
      seed.relationshipId,
      ALL_SHARING_ON,
    );

    const summary = await getPartnerSummaryForViewer(
      seed.partner.id,
      seed.relationshipId,
    );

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
    // A long gap the owner never overrode must not change the reported count.
    expect(summary.cycleTiming?.estimate?.basedOnCycles).toBe(1);
    expect(summary.cycleTiming?.inPeriod).toBe(true);
  });

  it("ships flow without a calendar date or any relative day position", async () => {
    const seed = await seedRichOwner();
    await updateSharingPreferencesForOwner(
      seed.owner.id,
      seed.relationshipId,
      { shareDetailView: true, shareDetailDates: false, shareDetailFlow: true },
    );

    const detail = await getPartnerDetailForViewer(
      seed.partner.id,
      seed.relationshipId,
    );

    expect(detail.fields).toEqual({ dates: false, flow: true });
    expect(detail.periods).toHaveLength(3);
    expect(detail.periods[0]).toEqual({
      days: [
        { flowLevel: "LIGHT" },
        { flowLevel: null },
        { flowLevel: "NO_FLOW" },
        { flowLevel: "HEAVY" },
        // Multi-day gap: nothing logged on days 5-8, and nothing may say so.
        { flowLevel: "MEDIUM" },
      ],
    });
    expect(detail.periods[1]).toEqual({ days: [] });
    expect(detail.periods[2]).toEqual({ days: [{ flowLevel: "HEAVY" }] });

    const payload = JSON.stringify(detail);
    expect(payload).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(payload).not.toContain('"date"');
    expect(payload).not.toContain('"startDate"');
    expect(payload).not.toContain('"endDate"');
    // A day number would leak the owner's cycle position without any date.
    expect(payload).not.toContain("dayNumber");
  });

  it("ships dates without any day-level flow", async () => {
    const seed = await seedRichOwner();
    await updateSharingPreferencesForOwner(
      seed.owner.id,
      seed.relationshipId,
      { shareDetailView: true, shareDetailDates: true, shareDetailFlow: false },
    );

    const detail = await getPartnerDetailForViewer(
      seed.partner.id,
      seed.relationshipId,
    );

    expect(detail.fields).toEqual({ dates: true, flow: false });
    expect(detail.periods[0]).toEqual({
      startDate: "2026-12-01",
      endDate: null,
    });
    expect(detail.periods[0]).not.toHaveProperty("days");
    expect(detail.periods[2]).toEqual({
      startDate: "2026-06-01",
      endDate: "2026-06-05",
    });

    const payload = JSON.stringify(detail);
    expect(payload).not.toContain("flowLevel");
    expect(payload).not.toContain("HEAVY");
    expect(payload).not.toContain("LIGHT");
  });

  it("ships both fields when both are on", async () => {
    const seed = await seedRichOwner();
    await updateSharingPreferencesForOwner(
      seed.owner.id,
      seed.relationshipId,
      ALL_SHARING_ON,
    );

    const detail = await getPartnerDetailForViewer(
      seed.partner.id,
      seed.relationshipId,
    );

    expect(detail.fields).toEqual({ dates: true, flow: true });
    expect(detail.periods[0]).toEqual({
      startDate: "2026-12-01",
      endDate: null,
      days: [
        { date: "2026-12-01", flowLevel: "LIGHT" },
        { date: "2026-12-02", flowLevel: null },
        { date: "2026-12-03", flowLevel: "NO_FLOW" },
        { date: "2026-12-04", flowLevel: "HEAVY" },
        { date: "2026-12-09", flowLevel: "MEDIUM" },
      ],
    });
  });

  it("clears the child toggles when the master goes off, so re-enabling shares nothing", async () => {
    const seed = await seedRichOwner();
    await updateSharingPreferencesForOwner(
      seed.owner.id,
      seed.relationshipId,
      {
        shareDetailView: true,
        shareDetailDates: true,
        shareDetailFlow: true,
      },
    );
    await expect(
      getPartnerDetailForViewer(seed.partner.id, seed.relationshipId),
    ).resolves.toMatchObject({ fields: { dates: true, flow: true } });

    const afterDisable = await updateSharingPreferencesForOwner(
      seed.owner.id,
      seed.relationshipId,
      { shareDetailView: false },
    );
    expect(afterDisable).toEqual({
      shareCycleTiming: false,
      shareHeavyFlowHeadsUp: false,
      shareDetailView: false,
      shareDetailDates: false,
      shareDetailFlow: false,
    });

    const stored = await db.sharingPreferences.findUniqueOrThrow({
      where: { relationshipId: seed.relationshipId },
    });
    expect(stored.shareDetailDates).toBe(false);
    expect(stored.shareDetailFlow).toBe(false);

    await expect(
      getPartnerDetailForViewer(seed.partner.id, seed.relationshipId),
    ).rejects.toBeInstanceOf(PartnerDetailDisabledError);

    // Re-enabling the master alone must not resurrect the old child choices.
    const afterReEnable = await updateSharingPreferencesForOwner(
      seed.owner.id,
      seed.relationshipId,
      { shareDetailView: true },
    );
    expect(afterReEnable.shareDetailDates).toBe(false);
    expect(afterReEnable.shareDetailFlow).toBe(false);
    await expect(
      getPartnerDetailForViewer(seed.partner.id, seed.relationshipId),
    ).rejects.toBeInstanceOf(PartnerDetailDisabledError);

    // Only an explicit field opt-in opens the view again.
    await updateSharingPreferencesForOwner(
      seed.owner.id,
      seed.relationshipId,
      { shareDetailDates: true },
    );
    await expect(
      getPartnerDetailForViewer(seed.partner.id, seed.relationshipId),
    ).resolves.toMatchObject({ fields: { dates: true, flow: false } });
  });

  it("refuses the detail view while the master toggle is off, even with both fields on", async () => {
    const seed = await seedRichOwner();
    await updateSharingPreferencesForOwner(
      seed.owner.id,
      seed.relationshipId,
      {
        shareDetailView: false,
        shareDetailDates: true,
        shareDetailFlow: true,
      },
    );

    await expect(
      getPartnerDetailForViewer(seed.partner.id, seed.relationshipId),
    ).rejects.toBeInstanceOf(PartnerDetailDisabledError);

    // A refused read is not a view.
    expect(
      await db.auditEvent.count({
        where: {
          ownerId: seed.owner.id,
          action: "PARTNER_VIEWED_DETAIL",
        },
      }),
    ).toBe(0);
  });
});

describe("heavy-flow heads-up contract", () => {
  it("reports no_active_period and never flags a closed heavy period", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);
    await createPeriod(owner.id, {
      startDate: "2026-12-01",
      endDate: "2026-12-04",
      days: [{ date: "2026-12-02", flowLevel: "HEAVY" }],
    });
    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareHeavyFlowHeadsUp: true,
    });

    const summary = await getPartnerSummaryForViewer(
      partner.id,
      relationshipId,
    );

    expect(summary.heavyFlowHeadsUp).toEqual({ status: "no_active_period" });
    expect(summary).not.toHaveProperty("cycleTiming");
  });

  it("reports none_flagged for an ongoing period without a heavy day", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);
    await createPeriod(owner.id, {
      startDate: "2026-12-01",
      endDate: null,
      days: [
        { date: "2026-12-01", flowLevel: "LIGHT" },
        { date: "2026-12-02", flowLevel: "MEDIUM" },
        { date: "2026-12-03", flowLevel: "NO_FLOW" },
        { date: "2026-12-04", flowLevel: null },
      ],
    });
    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareHeavyFlowHeadsUp: true,
    });

    const summary = await getPartnerSummaryForViewer(
      partner.id,
      relationshipId,
    );

    expect(summary.heavyFlowHeadsUp).toEqual({ status: "none_flagged" });
  });

  it("reports flagged for an ongoing period with one heavy day", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);
    await createPeriod(owner.id, {
      startDate: "2026-12-01",
      endDate: null,
      days: [
        { date: "2026-12-01", flowLevel: "LIGHT" },
        { date: "2026-12-03", flowLevel: "HEAVY" },
      ],
    });
    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareHeavyFlowHeadsUp: true,
    });

    const summary = await getPartnerSummaryForViewer(
      partner.id,
      relationshipId,
    );

    expect(summary.heavyFlowHeadsUp).toEqual({ status: "flagged" });
  });

  it("omits the heads-up entirely while the toggle is off", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);
    await createPeriod(owner.id, {
      startDate: "2026-12-01",
      endDate: null,
      days: [{ date: "2026-12-02", flowLevel: "HEAVY" }],
    });

    const summary = await getPartnerSummaryForViewer(
      partner.id,
      relationshipId,
    );

    expect(summary).not.toHaveProperty("heavyFlowHeadsUp");
    expect(summary.nothingShared).toBe(true);
  });
});

describe("revoke then re-invite", () => {  it("creates a fresh relationship with default-OFF consent and a dead old id", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const firstRelationshipId = await linkUsers(owner, partner);
    await updateSharingPreferencesForOwner(owner.id, firstRelationshipId, {
      shareCycleTiming: true,
      shareDetailView: true,
      shareDetailDates: true,
    });
    await revokePartnerForOwner(owner.id, firstRelationshipId);

    const secondRelationshipId = await linkUsers(owner, partner);

    expect(secondRelationshipId).not.toBe(firstRelationshipId);

    const freshPreferences = await db.sharingPreferences.findUniqueOrThrow({
      where: { relationshipId: secondRelationshipId },
    });
    expect(freshPreferences).toMatchObject({
      shareCycleTiming: false,
      shareHeavyFlowHeadsUp: false,
      shareDetailView: false,
      shareDetailDates: false,
      shareDetailFlow: false,
    });

    // The old id stays permanently dead for the partner and for the owner.
    await expect(
      getPartnerSummaryForViewer(partner.id, firstRelationshipId),
    ).rejects.toBeInstanceOf(PartnerAccessDeniedError);
    await expect(
      getPartnerDetailForViewer(partner.id, firstRelationshipId),
    ).rejects.toBeInstanceOf(PartnerAccessDeniedError);
    await expect(
      revokePartnerForOwner(owner.id, firstRelationshipId),
    ).rejects.toBeInstanceOf(PartnerRelationshipNotFoundError);
    await expect(
      updateSharingPreferencesForOwner(owner.id, firstRelationshipId, {
        shareCycleTiming: true,
      }),
    ).rejects.toBeInstanceOf(PartnerRelationshipNotFoundError);

    // The revoked history row and its consent row survive for the audit trail.
    const revoked = await db.partnerRelationship.findUniqueOrThrow({
      where: { id: firstRelationshipId },
    });
    expect(revoked.revokedAt).not.toBeNull();

    const summary = await getPartnerSummaryForViewer(
      partner.id,
      secondRelationshipId,
    );
    expect(summary.nothingShared).toBe(true);
    expect(summary.detailAvailable).toBe(false);
  });
});

describe("partner account deletion", () => {
  it("keeps the owner's chain valid and resolves the actor as Former user", async () => {
    const seed = await seedRichOwner();
    await updateSharingPreferencesForOwner(
      seed.owner.id,
      seed.relationshipId,
      ALL_SHARING_ON,
    );
    await getPartnerSummaryForViewer(seed.partner.id, seed.relationshipId);
    await getPartnerDetailForViewer(seed.partner.id, seed.relationshipId);

    const before = await getAuditLogForOwner(seed.owner.id);
    expect(before.integrity.valid).toBe(true);
    expect(before.totalCount).toBe(4);

    await db.user.delete({ where: { id: seed.partner.id } });

    const rows = await db.auditEvent.findMany({
      where: { ownerId: seed.owner.id },
      orderBy: { sequence: "asc" },
    });
    expect(rows).toHaveLength(4);
    expect(verifyAuditChain(rows).valid).toBe(true);

    const after = await getAuditLogForOwner(seed.owner.id);
    expect(after.integrity).toEqual({
      valid: true,
      checkedCount: 4,
      brokenAtSequence: null,
      reason: null,
    });

    const partnerEvents = after.events.filter(
      (event) => event.actorRole === "partner",
    );
    expect(partnerEvents.length).toBeGreaterThan(0);
    expect(
      partnerEvents.every((event) => event.actorDisplayName === "Former user"),
    ).toBe(true);

    const payload = JSON.stringify(after);
    expect(payload).not.toContain(seed.partner.email);
    expect(payload).toContain("Former user");

    // The relationship and its consent row are gone with the account.
    expect(
      await db.partnerRelationship.count({ where: { id: seed.relationshipId } }),
    ).toBe(0);
    expect(
      await db.sharingPreferences.count({
        where: { relationshipId: seed.relationshipId },
      }),
    ).toBe(0);
  });
});

describe("missing preferences row", () => {
  it("falls back to deny-by-default instead of failing open", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);
    await createPeriod(owner.id, {
      startDate: "2026-12-01",
      endDate: null,
      days: [{ date: "2026-12-02", flowLevel: "HEAVY" }],
    });

    // A row that never existed (or was lost) must read as every toggle OFF.
    await db.sharingPreferences.delete({ where: { relationshipId } });

    const summary = await getPartnerSummaryForViewer(
      partner.id,
      relationshipId,
    );
    expect(summary.nothingShared).toBe(true);
    expect(summary.detailAvailable).toBe(false);
    expect(summary).not.toHaveProperty("cycleTiming");
    expect(summary).not.toHaveProperty("heavyFlowHeadsUp");

    await expect(
      getPartnerDetailForViewer(partner.id, relationshipId),
    ).rejects.toBeInstanceOf(PartnerDetailDisabledError);

    // The owner's next write recreates the row.
    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareCycleTiming: true,
    });
    await expect(
      getPartnerSummaryForViewer(partner.id, relationshipId),
    ).resolves.toMatchObject({ nothingShared: false });
  });
});

describe("owner display name fallbacks", () => {
  it.each([
    ["empty", "", "Account owner"],
    ["whitespace-only", "   ", "Account owner"],
    ["newline-only", "\n\t", "Account owner"],
    ["padded", "  Ada  ", "Ada"],
  ])("renders a %s name as the expected label", async (_label, name, expected) => {
    userCounter += 1;
    const owner = await db.user.create({
      data: {
        name,
        email: `display-${Date.now()}-${userCounter}@example.com`,
        emailVerified: true,
      },
    });
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);
    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareDetailView: true,
      shareDetailDates: true,
    });

    const summary = await getPartnerSummaryForViewer(
      partner.id,
      relationshipId,
    );
    const detail = await getPartnerDetailForViewer(
      partner.id,
      relationshipId,
    );

    expect(summary.ownerDisplayName).toBe(expected);
    expect(detail.ownerDisplayName).toBe(expected);
  });
});

describe("detail period limit", () => {
  it("returns the 12 newest cycles, newest first, and hides the rest", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);

    const startDates: string[] = [];
    for (let index = 0; index < 13; index += 1) {
      const startDate = addIsoDays("2026-01-01", index * 3);
      startDates.push(startDate);
      await createPeriod(owner.id, { startDate, endDate: startDate });
    }

    await updateSharingPreferencesForOwner(owner.id, relationshipId, {
      shareDetailView: true,
      shareDetailDates: true,
    });

    const detail = await getPartnerDetailForViewer(
      partner.id,
      relationshipId,
    );

    expect(detail.periods).toHaveLength(12);
    expect(detail.periods[0]).toEqual({
      startDate: startDates[12],
      endDate: startDates[12],
    });
    // The oldest cycle is outside the window and must not be serialized.
    expect(JSON.stringify(detail)).not.toContain(startDates[0]);
  });
});

describe("audit page cap", () => {
  it("returns the newest 50 events but verifies the whole chain", async () => {
    const owner = await createUser("Owner");
    const partner = await createUser("Partner");
    const relationshipId = await linkUsers(owner, partner);

    const viewCount = MAX_AUDIT_EVENTS_RETURNED + 1;
    for (let index = 0; index < viewCount; index += 1) {
      await getPartnerSummaryForViewer(partner.id, relationshipId);
    }

    const audit = await getAuditLogForOwner(owner.id);
    const total = viewCount + 1;

    expect(audit.totalCount).toBe(total);
    expect(audit.events).toHaveLength(MAX_AUDIT_EVENTS_RETURNED);
    expect(audit.events[0].sequence).toBe(total);
    expect(audit.events[MAX_AUDIT_EVENTS_RETURNED - 1].sequence).toBe(
      total - MAX_AUDIT_EVENTS_RETURNED + 1,
    );
    expect(audit.integrity).toEqual({
      valid: true,
      checkedCount: total,
      brokenAtSequence: null,
      reason: null,
    });
  });
});

import type { FlowLevel, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { formatUtcDateToIso } from "@/features/cycles/dates";
import {
  estimateNextCycle,
  type CyclePeriodForEstimate,
} from "@/features/cycles/median";
import { appendAuditEventTx } from "./audit";
import {
  DEFAULT_SHARING_PREFERENCES,
  hasAnySharingEnabled,
  isPartnerDetailAvailable,
  type SharingPreferencesDto,
  type UpdateSharingPreferencesInput,
} from "./partner-schemas";

/** 404 for owner mutations: an id that is not the caller's is simply not found. */
export class PartnerRelationshipNotFoundError extends Error {
  constructor() {
    super("Partner relationship not found.");
    this.name = "PartnerRelationshipNotFoundError";
  }
}

/**
 * 403 for partner reads. Stranger, unlinked, revoked and never-accepted all
 * collapse into this one error so the answer never confirms an owner exists.
 */
export class PartnerAccessDeniedError extends Error {
  constructor() {
    super("Partner access denied.");
    this.name = "PartnerAccessDeniedError";
  }
}

export class PartnerDetailDisabledError extends Error {
  constructor() {
    super("Detailed view is not enabled.");
    this.name = "PartnerDetailDisabledError";
  }
}

export type HeavyFlowHeadsUpStatus =
  | "flagged"
  | "none_flagged"
  | "no_active_period";

export interface PartnerSummaryDto {
  relationshipId: string;
  ownerDisplayName: string;
  nothingShared: boolean;
  detailAvailable: boolean;
  cycleTiming?: {
    inPeriod: boolean;
    estimate: {
      windowStartDate: string;
      windowEndDate: string;
      basedOnCycles: number;
    } | null;
  };
  heavyFlowHeadsUp?: { status: HeavyFlowHeadsUpStatus };
}

export interface PartnerDetailDayDto {
  date?: string;
  flowLevel: FlowLevel | null;
}

export interface PartnerDetailPeriodDto {
  startDate?: string;
  endDate?: string | null;
  days?: PartnerDetailDayDto[];
}

export interface PartnerDetailDto {
  relationshipId: string;
  ownerDisplayName: string;
  fields: { dates: boolean; flow: boolean };
  periods: PartnerDetailPeriodDto[];
}

const OWNER_FALLBACK_NAME = "Account owner";
const DETAIL_PERIOD_LIMIT = 12;
const PREFERENCE_COLUMNS = {
  shareCycleTiming: true,
  shareHeavyFlowHeadsUp: true,
  shareDetailView: true,
  shareDetailDates: true,
  shareDetailFlow: true,
} as const;

function displayName(name: string | null | undefined, fallback: string): string {
  const trimmed = name?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : fallback;
}

type CycleTimingSummary = NonNullable<PartnerSummaryDto["cycleTiming"]>;

interface TimingPeriodRow {
  id: string;
  startDate: Date;
  endDate: Date | null;
  includeLongGap: boolean;
}

function toCycleTiming(rows: readonly TimingPeriodRow[]): CycleTimingSummary {
  const estimatorInput: CyclePeriodForEstimate[] = rows.map((row) => ({
    id: row.id,
    startDate: formatUtcDateToIso(row.startDate),
    endDate: row.endDate ? formatUtcDateToIso(row.endDate) : null,
    includeLongGap: row.includeLongGap,
  }));
  const { estimate } = estimateNextCycle(estimatorInput);

  return {
    inPeriod: rows.some((row) => row.endDate === null),
    estimate: estimate
      ? {
          windowStartDate: estimate.windowStartDate,
          windowEndDate: estimate.windowEndDate,
          basedOnCycles: estimate.basedOnCycles,
        }
      : null,
  };
}

function toHeavyFlowHeadsUp(
  ongoingPeriod: { days: readonly unknown[] } | null,
): { status: HeavyFlowHeadsUpStatus } {
  if (ongoingPeriod === null) {
    return { status: "no_active_period" };
  }
  return { status: ongoingPeriod.days.length > 0 ? "flagged" : "none_flagged" };
}

function toPreferencesDto(
  row: SharingPreferencesDto | null | undefined,
): SharingPreferencesDto {
  if (!row) {
    return { ...DEFAULT_SHARING_PREFERENCES };
  }
  return {
    shareCycleTiming: row.shareCycleTiming,
    shareHeavyFlowHeadsUp: row.shareHeavyFlowHeadsUp,
    shareDetailView: row.shareDetailView,
    shareDetailDates: row.shareDetailDates,
    shareDetailFlow: row.shareDetailFlow,
  };
}

/**
 * Per-owner serialization point: every preference write, revoke and audit
 * append locks this row first, so one owner's chain is appended one event at a
 * time even across concurrent partner requests.
 */
async function lockOwnerRow(
  tx: Prisma.TransactionClient,
  ownerId: string,
): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${ownerId} FOR NO KEY UPDATE`;
}

export async function updateSharingPreferencesForOwner(
  ownerId: string,
  relationshipId: string,
  patch: UpdateSharingPreferencesInput,
  now: Date = new Date(),
): Promise<SharingPreferencesDto> {
  return db.$transaction(async (tx) => {
    await lockOwnerRow(tx, ownerId);

    const relationship = await tx.partnerRelationship.findFirst({
      where: { id: relationshipId, ownerId, revokedAt: null },
      select: { id: true },
    });
    if (!relationship) {
      throw new PartnerRelationshipNotFoundError();
    }

    // A boolean-only patch is assignable to both the create and update input
    // shapes; a Prisma update input would drag the nested relation into create.
    type PreferencePatch = Partial<
      Record<
        | "shareCycleTiming"
        | "shareHeavyFlowHeadsUp"
        | "shareDetailView"
        | "shareDetailDates"
        | "shareDetailFlow",
        boolean
      >
    >;
    const data: PreferencePatch = {};
    if (patch.shareCycleTiming !== undefined) {
      data.shareCycleTiming = patch.shareCycleTiming;
    }
    if (patch.shareHeavyFlowHeadsUp !== undefined) {
      data.shareHeavyFlowHeadsUp = patch.shareHeavyFlowHeadsUp;
    }
    if (patch.shareDetailView !== undefined) {
      data.shareDetailView = patch.shareDetailView;
    }
    if (patch.shareDetailDates !== undefined) {
      data.shareDetailDates = patch.shareDetailDates;
    }
    if (patch.shareDetailFlow !== undefined) {
      data.shareDetailFlow = patch.shareDetailFlow;
    }

    // Turning Detailed view off must clear its child toggles too, or re-enabling
    // the master would silently resume sharing fields the owner no longer chose.
    if (patch.shareDetailView === false) {
      data.shareDetailDates = false;
      data.shareDetailFlow = false;
    }

    const saved = await tx.sharingPreferences.upsert({
      where: { relationshipId },
      create: { relationshipId, ...data },
      update: data,
      select: PREFERENCE_COLUMNS,
    });

    await appendAuditEventTx(tx, {
      ownerId,
      actorId: ownerId,
      relationshipId,
      action: "PREFERENCES_UPDATED",
      now,
    });

    return toPreferencesDto(saved);
  });
}

export async function revokePartnerForOwner(
  ownerId: string,
  relationshipId: string,
  now: Date = new Date(),
): Promise<void> {
  await db.$transaction(async (tx) => {
    await lockOwnerRow(tx, ownerId);

    const revoked = await tx.partnerRelationship.updateMany({
      where: { id: relationshipId, ownerId, revokedAt: null },
      data: { revokedAt: now },
    });
    if (revoked.count !== 1) {
      throw new PartnerRelationshipNotFoundError();
    }

    await appendAuditEventTx(tx, {
      ownerId,
      actorId: ownerId,
      relationshipId,
      action: "PARTNER_REVOKED",
      now,
    });
  });
}

/**
 * Viewer-side unlink. The partner can only close their own relationship, and
 * the revoke is written into the owner's hash chain with the partner as actor
 * so the owner's log still explains why access ended.
 */
export async function leavePartnerRelationshipForViewer(
  partnerId: string,
  relationshipId: string,
  now: Date = new Date(),
): Promise<void> {
  // Read-only probe: an owner or a stranger costs one indexed lookup and never
  // holds the owner row lock that serializes the whole chain.
  const probe = await db.partnerRelationship.findFirst({
    where: { id: relationshipId, partnerId, revokedAt: null },
    select: { id: true, ownerId: true },
  });
  if (!probe) {
    throw new PartnerRelationshipNotFoundError();
  }

  await db.$transaction(async (tx) => {
    await lockOwnerRow(tx, probe.ownerId);

    // Re-checked under the lock: a revoke that committed while we waited wins.
    const revoked = await tx.partnerRelationship.updateMany({
      where: { id: relationshipId, partnerId, revokedAt: null },
      data: { revokedAt: now },
    });
    if (revoked.count !== 1) {
      throw new PartnerRelationshipNotFoundError();
    }

    await appendAuditEventTx(tx, {
      ownerId: probe.ownerId,
      actorId: partnerId,
      relationshipId,
      action: "PARTNER_REVOKED",
      now,
    });
  });
}


/**
 * Cheap read-only probe before any lock: a stranger costs one indexed lookup
 * instead of holding an owner row lock (and therefore the whole owner's
 * sharing writes) for the length of a request.
 */
async function findActiveRelationshipOwnerId(
  partnerId: string,
  relationshipId: string,
): Promise<string> {
  const existing = await db.partnerRelationship.findFirst({
    where: { id: relationshipId, partnerId, revokedAt: null },
    select: { ownerId: true },
  });
  if (!existing) {
    throw new PartnerAccessDeniedError();
  }
  return existing.ownerId;
}

export async function getPartnerSummaryForViewer(
  partnerId: string,
  relationshipId: string,
  now: Date = new Date(),
): Promise<PartnerSummaryDto> {
  const ownerIdHint = await findActiveRelationshipOwnerId(
    partnerId,
    relationshipId,
  );

  return db.$transaction(async (tx) => {
    // Serializes with revoke and with every other audit append for this owner.
    await lockOwnerRow(tx, ownerIdHint);

    // Re-read under the lock: a revoke that committed while we waited must win.
    const relationship = await tx.partnerRelationship.findFirst({
      where: { id: relationshipId, partnerId, revokedAt: null },
      select: {
        id: true,
        ownerId: true,
        owner: { select: { name: true } },
        preferences: { select: PREFERENCE_COLUMNS },
      },
    });
    if (!relationship) {
      throw new PartnerAccessDeniedError();
    }

    const preferences = toPreferencesDto(relationship.preferences);
    const detailAvailable = isPartnerDetailAvailable(preferences);
    const nothingShared = !hasAnySharingEnabled(preferences);

    const summary: PartnerSummaryDto = {
      relationshipId,
      ownerDisplayName: displayName(relationship.owner.name, OWNER_FALLBACK_NAME),
      nothingShared,
      detailAvailable,
    };

    // The owner's period rows are only touched when a Tier 1 toggle is on, and
    // only the columns the estimator needs are selected (ids stay server-side
    // for the estimator's gap keys).
    if (preferences.shareCycleTiming) {
      if (preferences.shareHeavyFlowHeadsUp) {
        // One query for both signals: `inPeriod` and the heads-up then describe
        // the same ongoing row instead of two snapshots taken moments apart.
        const rows = await tx.period.findMany({
          where: { userId: relationship.ownerId },
          orderBy: { startDate: "asc" },
          select: {
            id: true,
            startDate: true,
            endDate: true,
            includeLongGap: true,
            days: {
              where: { flowLevel: "HEAVY" },
              select: { id: true },
              take: 1,
            },
          },
        });

        summary.cycleTiming = toCycleTiming(rows);
        summary.heavyFlowHeadsUp = toHeavyFlowHeadsUp(
          rows.find((row) => row.endDate === null) ?? null,
        );
      } else {
        const rows = await tx.period.findMany({
          where: { userId: relationship.ownerId },
          orderBy: { startDate: "asc" },
          select: {
            id: true,
            startDate: true,
            endDate: true,
            includeLongGap: true,
          },
        });

        summary.cycleTiming = toCycleTiming(rows);
      }
    } else if (preferences.shareHeavyFlowHeadsUp) {
      const activePeriod = await tx.period.findFirst({
        where: { userId: relationship.ownerId, endDate: null },
        select: {
          days: {
            where: { flowLevel: "HEAVY" },
            select: { id: true },
            take: 1,
          },
        },
      });

      summary.heavyFlowHeadsUp = toHeavyFlowHeadsUp(activePeriod);
    }

    await appendAuditEventTx(tx, {
      ownerId: relationship.ownerId,
      actorId: partnerId,
      relationshipId,
      action: "PARTNER_VIEWED_SUMMARY",
      now,
    });

    return summary;
  });
}

export async function getPartnerDetailForViewer(
  partnerId: string,
  relationshipId: string,
  now: Date = new Date(),
): Promise<PartnerDetailDto> {
  const ownerIdHint = await findActiveRelationshipOwnerId(
    partnerId,
    relationshipId,
  );

  return db.$transaction(async (tx) => {
    await lockOwnerRow(tx, ownerIdHint);

    const relationship = await tx.partnerRelationship.findFirst({
      where: { id: relationshipId, partnerId, revokedAt: null },
      select: {
        ownerId: true,
        owner: { select: { name: true } },
        preferences: { select: PREFERENCE_COLUMNS },
      },
    });
    if (!relationship) {
      throw new PartnerAccessDeniedError();
    }

    const preferences = toPreferencesDto(relationship.preferences);
    if (!isPartnerDetailAvailable(preferences)) {
      // No PARTNER_VIEWED_DETAIL event: the request was refused, not viewed.
      throw new PartnerDetailDisabledError();
    }

    const includeDates = preferences.shareDetailDates;
    const includeFlow = preferences.shareDetailFlow;
    const orderBy = { startDate: "desc" as const };
    const where = { userId: relationship.ownerId };

    // Deliberately excludes `id`, `privateNoteEncrypted` and `includeLongGap`:
    // nothing unshared is ever selected, so it cannot leak by accident.
    const periods: PartnerDetailPeriodDto[] = [];

    if (includeFlow) {
      if (includeDates) {
        const rows = await tx.period.findMany({
          where,
          orderBy,
          take: DETAIL_PERIOD_LIMIT,
          select: {
            startDate: true,
            endDate: true,
            days: {
              select: { date: true, flowLevel: true },
              orderBy: { date: "asc" },
            },
          },
        });

        for (const row of rows) {
          periods.push({
            startDate: formatUtcDateToIso(row.startDate),
            endDate: row.endDate ? formatUtcDateToIso(row.endDate) : null,
            days: row.days.map((day) => ({
              date: formatUtcDateToIso(day.date),
              flowLevel: day.flowLevel,
            })),
          });
        }
      } else {
        // Day positions are never selected, let alone sent: a day number or a
        // date gap would pin the cycle's relative timing even without dates.
        const rows = await tx.period.findMany({
          where,
          orderBy,
          take: DETAIL_PERIOD_LIMIT,
          select: {
            days: {
              select: { flowLevel: true },
              orderBy: { date: "asc" },
            },
          },
        });

        for (const row of rows) {
          const days: PartnerDetailDayDto[] = row.days.map((day) => ({
            flowLevel: day.flowLevel,
          }));
          periods.push({ days });
        }
      }
    } else {
      const rows = await tx.period.findMany({
        where,
        orderBy,
        take: DETAIL_PERIOD_LIMIT,
        select: { startDate: true, endDate: true },
      });

      for (const row of rows) {
        periods.push({
          startDate: formatUtcDateToIso(row.startDate),
          endDate: row.endDate ? formatUtcDateToIso(row.endDate) : null,
        });
      }
    }

    await appendAuditEventTx(tx, {
      ownerId: relationship.ownerId,
      actorId: partnerId,
      relationshipId,
      action: "PARTNER_VIEWED_DETAIL",
      now,
    });

    return {
      relationshipId,
      ownerDisplayName: displayName(
        relationship.owner.name,
        OWNER_FALLBACK_NAME,
      ),
      fields: { dates: includeDates, flow: includeFlow },
      periods,
    };
  });
}

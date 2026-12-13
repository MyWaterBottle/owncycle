import { createHash, timingSafeEqual } from "node:crypto";
import type { AuditAction, Prisma } from "@prisma/client";
import { db } from "@/lib/db";

/**
 * `prevHash` of the first event of every owner's chain. A real hash could never
 * collide with this literal because hashes are 64 lowercase hex characters.
 */
export const AUDIT_GENESIS_PREV_HASH = "GENESIS";

/** The owner-facing log is a summary: the full chain is always verified first. */
export const MAX_AUDIT_EVENTS_RETURNED = 50;

const AUDIT_HASH_VERSION = 1;
const AUDIT_HASH_PATTERN = /^[0-9a-f]{64}$/;

export interface AuditChainRecord {
  ownerId: string;
  actorId: string;
  relationshipId: string | null;
  action: AuditAction;
  sequence: number;
  createdAt: Date;
  prevHash: string;
  hash: string;
}

export interface AuditEventRow extends AuditChainRecord {
  id: string;
}

export interface AuditChainIntegrity {
  valid: boolean;
  checkedCount: number;
  brokenAtSequence: number | null;
  reason: string | null;
}

export interface AuditLogEntryDto {
  id: string;
  sequence: number;
  action: AuditAction;
  actorRole: "owner" | "partner";
  actorDisplayName: string;
  createdAt: string;
}

export interface AuditLogResponseDto {
  events: AuditLogEntryDto[];
  integrity: AuditChainIntegrity;
  totalCount: number;
}

interface AuditHashInput {
  ownerId: string;
  actorId: string;
  relationshipId: string | null;
  action: AuditAction;
  sequence: number;
  createdAtIso: string;
  prevHash: string;
}

/**
 * Deterministic SHA-256 over a fixed key order and an explicit version tag, so
 * a later format change can never silently invalidate an existing chain.
 */
export function computeAuditEventHash(input: AuditHashInput): string {
  const payload = JSON.stringify({
    version: AUDIT_HASH_VERSION,
    ownerId: input.ownerId,
    actorId: input.actorId,
    relationshipId: input.relationshipId,
    action: input.action,
    sequence: input.sequence,
    createdAt: input.createdAtIso,
    prevHash: input.prevHash,
  });

  return createHash("sha256").update(payload, "utf8").digest("hex");
}

function hashesMatch(expected: string, actual: string): boolean {
  if (!AUDIT_HASH_PATTERN.test(actual) || expected.length !== actual.length) {
    return false;
  }
  return timingSafeEqual(
    Buffer.from(expected, "utf8"),
    Buffer.from(actual, "utf8"),
  );
}

const INTACT: AuditChainIntegrity = {
  valid: true,
  checkedCount: 0,
  brokenAtSequence: null,
  reason: null,
};

function broken(
  sequence: number,
  reason: string,
  checkedCount: number,
): AuditChainIntegrity {
  return {
    valid: false,
    checkedCount,
    brokenAtSequence: sequence,
    reason,
  };
}

/**
 * Verifies every link: contiguous sequence, `prevHash` pointing at the previous
 * row's hash, and a hash that still matches the row's own contents. Any edit to
 * an older row therefore breaks the chain at that row, not only at the newest.
 */
export function verifyAuditChain(
  events: readonly AuditChainRecord[],
): AuditChainIntegrity {
  if (events.length === 0) {
    return { ...INTACT };
  }

  const ordered = [...events].sort((left, right) => left.sequence - right.sequence);
  let previous: AuditChainRecord | null = null;

  for (const [index, event] of ordered.entries()) {
    if (index === 0) {
      if (event.sequence !== 1) {
        return broken(event.sequence, "The chain does not start at sequence 1.", index);
      }
      if (event.prevHash !== AUDIT_GENESIS_PREV_HASH) {
        return broken(
          event.sequence,
          "The first event is not anchored to GENESIS.",
          index,
        );
      }
    } else if (previous !== null) {
      // One owner per chain: a foreign row means someone spliced two owners'
      // chains together to hide a deletion.
      if (event.ownerId !== previous.ownerId) {
        return broken(
          event.sequence,
          "Audit chain contains events from multiple owners.",
          index,
        );
      }
      if (event.sequence !== previous.sequence + 1) {
        return broken(
          event.sequence,
          "A sequence number is missing from the chain.",
          index,
        );
      }
      if (event.prevHash !== previous.hash) {
        return broken(
          event.sequence,
          "The previous hash link does not match.",
          index,
        );
      }
    }

    const expected = computeAuditEventHash({
      ownerId: event.ownerId,
      actorId: event.actorId,
      relationshipId: event.relationshipId,
      action: event.action,
      sequence: event.sequence,
      createdAtIso: event.createdAt.toISOString(),
      prevHash: event.prevHash,
    });

    if (!hashesMatch(expected, event.hash)) {
      return broken(
        event.sequence,
        "The event hash does not match its contents.",
        index,
      );
    }

    previous = event;
  }

  return {
    valid: true,
    checkedCount: ordered.length,
    brokenAtSequence: null,
    reason: null,
  };
}

function displayName(name: string | null | undefined, fallback: string): string {
  const trimmed = name?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : fallback;
}

/**
 * Must run inside a transaction whose caller already holds
 * `SELECT "id" FROM "User" WHERE "id" = $ownerId FOR NO KEY UPDATE`; that lock is
 * what serializes concurrent appends so no two rows can claim a sequence.
 */
export async function appendAuditEventTx(
  tx: Prisma.TransactionClient,
  input: {
    ownerId: string;
    actorId: string;
    relationshipId: string | null;
    action: AuditAction;
    now: Date;
  },
): Promise<AuditEventRow> {
  const latest = await tx.auditEvent.findFirst({
    where: { ownerId: input.ownerId },
    orderBy: { sequence: "desc" },
    select: { sequence: true, hash: true },
  });

  const sequence = (latest?.sequence ?? 0) + 1;
  const prevHash = latest?.hash ?? AUDIT_GENESIS_PREV_HASH;
  const createdAtIso = input.now.toISOString();

  const hash = computeAuditEventHash({
    ownerId: input.ownerId,
    actorId: input.actorId,
    relationshipId: input.relationshipId,
    action: input.action,
    sequence,
    createdAtIso,
    prevHash,
  });

  return tx.auditEvent.create({
    data: {
      ownerId: input.ownerId,
      actorId: input.actorId,
      relationshipId: input.relationshipId,
      action: input.action,
      sequence,
      prevHash,
      hash,
      createdAt: input.now,
    },
  });
}

/**
 * Owner-only read. The whole chain is loaded and verified before the newest
 * page is returned, otherwise tampering with an event older than the page
 * would never be detected.
 */
export async function getAuditLogForOwner(
  ownerId: string,
): Promise<AuditLogResponseDto> {
  const rows = await db.auditEvent.findMany({
    where: { ownerId },
    orderBy: { sequence: "asc" },
    select: {
      id: true,
      ownerId: true,
      actorId: true,
      relationshipId: true,
      action: true,
      sequence: true,
      prevHash: true,
      hash: true,
      createdAt: true,
    },
  });

  const integrity = verifyAuditChain(rows);
  const newest = rows.slice(-MAX_AUDIT_EVENTS_RETURNED).reverse();

  const actorIds = [...new Set(rows.map((row) => row.actorId))];
  const actors =
    actorIds.length === 0
      ? []
      : await db.user.findMany({
          where: { id: { in: actorIds } },
          select: { id: true, name: true },
        });
  const namesById = new Map(actors.map((actor) => [actor.id, actor.name]));

  return {
    events: newest.map((row) => {
      const actorRole = row.actorId === row.ownerId ? "owner" : "partner";
      return {
        id: row.id,
        sequence: row.sequence,
        action: row.action,
        actorRole,
        actorDisplayName: namesById.has(row.actorId)
          ? displayName(
              namesById.get(row.actorId),
              actorRole === "owner" ? "Account owner" : "Partner",
            )
          : "Former user",
        createdAt: row.createdAt.toISOString(),
      };
    }),
    integrity,
    totalCount: rows.length,
  };
}

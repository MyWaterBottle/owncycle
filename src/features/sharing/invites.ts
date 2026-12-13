import { createHash, randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { appendAuditEventTx } from "./audit";
import {
  INVITE_TTL_HOURS,
  MAX_ACTIVE_PARTNERS_PER_OWNER,
  MAX_PENDING_INVITES_PER_OWNER,
} from "./invite-schemas";
import {
  DEFAULT_SHARING_PREFERENCES,
  type SharingPreferencesDto,
} from "./partner-schemas";

export class InviteNotFoundError extends Error {
  constructor() {
    super("Invite not found.");
    this.name = "InviteNotFoundError";
  }
}

/** Generic on purpose: nonexistent, expired, already-used and cancelled links
 * all collapse to this one error, or the endpoint becomes an invite oracle.
 * `InviteSelfAcceptError` only reaches the owner of that exact link, and
 * `InviteAlreadyLinkedError`/`InviteLimitError` fire only after the caller has
 * proven possession of a live 256-bit token. */
export class InviteUnavailableError extends Error {
  constructor() {
    super("Invite unavailable.");
    this.name = "InviteUnavailableError";
  }
}

export class InviteSelfAcceptError extends Error {
  constructor() {
    super("You cannot accept your own invite link.");
    this.name = "InviteSelfAcceptError";
  }
}

export class InviteAlreadyLinkedError extends Error {
  constructor() {
    super("You are already linked with this account owner.");
    this.name = "InviteAlreadyLinkedError";
  }
}

export class InviteLimitError extends Error {
  constructor() {
    super("Sharing limit reached.");
    this.name = "InviteLimitError";
  }
}

export interface PendingInviteDto {
  id: string;
  label: string | null;
  createdAt: string;
  expiresAt: string;
}

export interface ActivePartnerDto {
  id: string;
  partnerName: string;
  partnerEmailMasked: string;
  createdAt: string;
  preferences: SharingPreferencesDto;
}

export interface LinkedOwnerDto {
  id: string;
  ownerDisplayName: string;
  createdAt: string;
}

export interface SharingOverviewDto {
  pendingInvites: PendingInviteDto[];
  activePartners: ActivePartnerDto[];
  linkedOwners: LinkedOwnerDto[];
}

export interface CreatedInviteDto {
  invite: PendingInviteDto;
  token: string;
  invitePath: string;
}

export interface AcceptedRelationshipDto {
  id: string;
  ownerDisplayName: string;
  createdAt: string;
}

const OWNER_FALLBACK_NAME = "Account owner";
const PARTNER_FALLBACK_NAME = "Unnamed viewer";

function generateInviteToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function displayName(name: string | null | undefined, fallback: string): string {
  const trimmed = name?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : fallback;
}

/**
 * The owner only needs to recognise who accepted, so the API never returns a
 * full address: a leaked or forwarded `GET /api/invites` payload then cannot be
 * harvested for partner emails.
 */
export function maskEmail(email: string): string {
  const trimmed = email.trim();
  const atIndex = trimmed.lastIndexOf("@");
  if (atIndex < 0) {
    return "•••";
  }

  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  if (domain.length === 0) {
    return "•••";
  }
  if (local.length <= 1) {
    return `•••@${domain}`;
  }
  return `${local[0]}•••@${domain}`;
}

function prismaErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

function postgresErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }

  const record = error as { code?: unknown; meta?: unknown; message?: unknown };
  const candidates: unknown[] = [record.code, record.message];

  if (typeof record.meta === "object" && record.meta !== null) {
    const meta = record.meta as { code?: unknown; message?: unknown };
    candidates.push(meta.code, meta.message);
  }

  for (const candidate of candidates) {
    if (typeof candidate !== "string") {
      continue;
    }
    if (candidate === "23505" || candidate === "23514") {
      return candidate;
    }
    const match = candidate.match(/\b(23505|23514)\b/);
    if (match) {
      return match[1];
    }
  }

  return undefined;
}

function mentions(error: unknown, needle: string): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }

  const record = error as { message?: unknown; meta?: unknown };
  const candidates: unknown[] = [record.message];

  if (typeof record.meta === "object" && record.meta !== null) {
    const meta = record.meta as Record<string, unknown>;
    candidates.push(meta.message, meta.constraint, meta.cause);
  }

  return candidates.some(
    (candidate) => typeof candidate === "string" && candidate.includes(needle),
  );
}

function isDomainError(error: unknown): boolean {
  return (
    error instanceof InviteNotFoundError ||
    error instanceof InviteUnavailableError ||
    error instanceof InviteSelfAcceptError ||
    error instanceof InviteAlreadyLinkedError ||
    error instanceof InviteLimitError
  );
}

/**
 * Maps the two concurrency collisions the accept path can hit back onto domain
 * errors. Raw Prisma/Postgres messages never escape this layer.
 */
function mapAcceptError(error: unknown): Error {
  if (isDomainError(error)) {
    return error as Error;
  }

  // Constraint names are checked first: Prisma flattens some Postgres errors
  // into one generic code, so only the message/detail still names the rule.
  if (mentions(error, "PartnerRelationship_no_self_link")) {
    return new InviteSelfAcceptError();
  }
  if (mentions(error, "PartnerRelationship_active_owner_partner_key")) {
    return new InviteAlreadyLinkedError();
  }
  if (
    mentions(error, "PartnerInvitation_not_accepted_and_revoked") ||
    mentions(error, "PartnerInvitation_no_self_accept")
  ) {
    return new InviteUnavailableError();
  }
  if (mentions(error, "tokenHash")) {
    // A hash collision is the only way this unique index can fire here; treat
    // it as an unusable link rather than claiming a relationship exists.
    return new InviteUnavailableError();
  }

  const code = postgresErrorCode(error);
  if (code === "23505") {
    return new InviteAlreadyLinkedError();
  }
  if (code === "23514") {
    return new InviteSelfAcceptError();
  }
  if (prismaErrorCode(error) === "P2002") {
    return new InviteAlreadyLinkedError();
  }

  return new Error("Database operation failed.");
}

export async function getSharingOverviewForUser(
  userId: string,
  now: Date = new Date(),
): Promise<SharingOverviewDto> {
  const [pendingInvites, activePartners, linkedOwners] = await Promise.all([
    db.partnerInvitation.findMany({
      where: {
        ownerId: userId,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, label: true, createdAt: true, expiresAt: true },
    }),
    db.partnerRelationship.findMany({
      where: { ownerId: userId, revokedAt: null },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        createdAt: true,
        partner: { select: { name: true, email: true } },
        preferences: {
          select: {
            shareCycleTiming: true,
            shareHeavyFlowHeadsUp: true,
            shareDetailView: true,
            shareDetailDates: true,
            shareDetailFlow: true,
          },
        },
      },
    }),
    db.partnerRelationship.findMany({
      where: { partnerId: userId, revokedAt: null },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        createdAt: true,
        owner: { select: { name: true } },
      },
    }),
  ]);

  return {
    pendingInvites: pendingInvites.map((invite) => ({
      id: invite.id,
      label: invite.label,
      createdAt: invite.createdAt.toISOString(),
      expiresAt: invite.expiresAt.toISOString(),
    })),
    activePartners: activePartners.map((relationship) => ({
      id: relationship.id,
      partnerName: displayName(
        relationship.partner.name,
        PARTNER_FALLBACK_NAME,
      ),
      partnerEmailMasked: maskEmail(relationship.partner.email),
      createdAt: relationship.createdAt.toISOString(),
      preferences: relationship.preferences
        ? {
            shareCycleTiming: relationship.preferences.shareCycleTiming,
            shareHeavyFlowHeadsUp:
              relationship.preferences.shareHeavyFlowHeadsUp,
            shareDetailView: relationship.preferences.shareDetailView,
            shareDetailDates: relationship.preferences.shareDetailDates,
            shareDetailFlow: relationship.preferences.shareDetailFlow,
          }
        : { ...DEFAULT_SHARING_PREFERENCES },
    })),
    linkedOwners: linkedOwners.map((relationship) => ({
      id: relationship.id,
      ownerDisplayName: displayName(
        relationship.owner.name,
        OWNER_FALLBACK_NAME,
      ),
      createdAt: relationship.createdAt.toISOString(),
    })),
  };
}

export async function createInviteForUser(
  ownerId: string,
  input: { label?: string | null },
  now: Date = new Date(),
): Promise<CreatedInviteDto> {
  const token = generateInviteToken();
  const tokenHash = hashInviteToken(token);
  const expiresAt = new Date(now.getTime() + INVITE_TTL_HOURS * 3_600_000);

  try {
    const invite = await db.$transaction(async (tx) => {
      // Serialize per-owner cap checks under READ COMMITTED without blocking
      // concurrent FK inserts into Period/Session (FOR KEY SHARE compatible).
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${ownerId} FOR NO KEY UPDATE`;

      const activePartners = await tx.partnerRelationship.count({
        where: { ownerId, revokedAt: null },
      });
      if (activePartners >= MAX_ACTIVE_PARTNERS_PER_OWNER) {
        throw new InviteLimitError();
      }

      const pendingInvites = await tx.partnerInvitation.count({
        where: {
          ownerId,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: now },
        },
      });
      if (pendingInvites >= MAX_PENDING_INVITES_PER_OWNER) {
        throw new InviteLimitError();
      }

      return tx.partnerInvitation.create({
        data: { ownerId, tokenHash, label: input.label ?? null, expiresAt },
        select: { id: true, label: true, createdAt: true, expiresAt: true },
      });
    });

    return {
      invite: {
        id: invite.id,
        label: invite.label,
        createdAt: invite.createdAt.toISOString(),
        expiresAt: invite.expiresAt.toISOString(),
      },
      token,
      invitePath: `/invite/${token}`,
    };
  } catch (error) {
    if (isDomainError(error)) {
      throw error;
    }
    throw new Error("Database operation failed.");
  }
}

export async function cancelInviteForUser(
  ownerId: string,
  inviteId: string,
  now: Date = new Date(),
): Promise<void> {
  try {
    // The whole rule lives in the WHERE clause: a read-then-write would let a
    // concurrent accept slip between the check and the revoke.
    const cancelled = await db.partnerInvitation.updateMany({
      where: {
        id: inviteId,
        ownerId,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      data: { revokedAt: now },
    });

    if (cancelled.count !== 1) {
      throw new InviteNotFoundError();
    }
  } catch (error) {
    if (isDomainError(error)) {
      throw error;
    }
    throw new Error("Database operation failed.");
  }
}

export async function acceptInviteAsPartner(
  partnerId: string,
  rawToken: string,
  now: Date = new Date(),
): Promise<AcceptedRelationshipDto> {
  const tokenHash = hashInviteToken(rawToken);

  try {
    return await db.$transaction(async (tx) => {
      // Single conditional UPDATE is the claim: Postgres serialises the row
      // lock, so exactly one of two simultaneous accepts can flip acceptedAt.
      const claimed = await tx.partnerInvitation.updateMany({
        where: {
          tokenHash,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: now },
          ownerId: { not: partnerId },
        },
        data: { acceptedAt: now, acceptedByUserId: partnerId },
      });

      if (claimed.count !== 1) {
        // Only the owner of this exact link learns it was their own invite;
        // everyone else gets the same generic answer as a dead link.
        const ownInvite = await tx.partnerInvitation.findFirst({
          where: { tokenHash, ownerId: partnerId },
          select: { id: true },
        });
        throw ownInvite
          ? new InviteSelfAcceptError()
          : new InviteUnavailableError();
      }

      const invite = await tx.partnerInvitation.findUniqueOrThrow({
        where: { tokenHash },
        select: {
          id: true,
          ownerId: true,
          owner: { select: { name: true } },
        },
      });

      // Serialize per-owner partner-cap checks under READ COMMITTED; acquired
      // after claiming this invite row (createInviteForUser never locks existing
      // PartnerInvitation rows, so lock ordering stays deadlock-free).
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${invite.ownerId} FOR NO KEY UPDATE`;

      // Both guards below run after the claim so their failure rolls the claim
      // back, leaving the invite unburned for a legitimate future accept.
      const existing = await tx.partnerRelationship.findFirst({
        where: { ownerId: invite.ownerId, partnerId, revokedAt: null },
        select: { id: true },
      });
      if (existing) {
        throw new InviteAlreadyLinkedError();
      }

      const activePartnerCount = await tx.partnerRelationship.count({
        where: { ownerId: invite.ownerId, revokedAt: null },
      });
      if (activePartnerCount >= MAX_ACTIVE_PARTNERS_PER_OWNER) {
        throw new InviteLimitError();
      }

      const relationship = await tx.partnerRelationship.create({
        data: { ownerId: invite.ownerId, partnerId, invitationId: invite.id },
        select: { id: true, createdAt: true },
      });

      // Consent starts OFF and the accept itself is the chain's first event.
      await tx.sharingPreferences.create({
        data: { relationshipId: relationship.id },
      });
      await appendAuditEventTx(tx, {
        ownerId: invite.ownerId,
        actorId: partnerId,
        relationshipId: relationship.id,
        action: "INVITE_ACCEPTED",
        now,
      });

      return {
        id: relationship.id,
        ownerDisplayName: displayName(invite.owner.name, OWNER_FALLBACK_NAME),
        createdAt: relationship.createdAt.toISOString(),
      };
    });
  } catch (error) {
    throw mapAcceptError(error);
  }
}

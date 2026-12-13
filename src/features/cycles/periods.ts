import { randomUUID } from "node:crypto";
import type { FlowLevel, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import {
  decryptPrivateNote,
  encryptPrivateNote,
  EncryptionConfigError,
  EncryptionError,
} from "@/lib/encryption";
import {
  diffIsoDaysInclusive,
  formatUtcDateToIso,
  parseIsoDateToUtc,
} from "./dates";
import {
  MAX_PERIOD_DAYS,
  type CreatePeriodInput,
  type PeriodDayInput,
  type UpdatePeriodInput,
} from "./period-schemas";

export class PeriodNotFoundError extends Error {
  constructor() {
    super("Period not found.");
    this.name = "PeriodNotFoundError";
  }
}

export class PeriodOverlapError extends Error {
  constructor() {
    super("Period overlaps an existing period.");
    this.name = "PeriodOverlapError";
  }
}

export class PeriodValidationError extends Error {
  constructor() {
    super("Invalid period data.");
    this.name = "PeriodValidationError";
  }
}

export interface PeriodDayDto {
  date: string;
  flowLevel: FlowLevel | null;
}

export interface PeriodDto {
  id: string;
  startDate: string;
  endDate: string | null;
  days: PeriodDayDto[];
  privateNote: string | null;
  includeLongGap: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * List-safe projection: it reports only whether a note exists. The plaintext
 * (and the DEK needed to read it) never leaves the database on the list path.
 */
export interface PeriodSummaryDto {
  id: string;
  startDate: string;
  endDate: string | null;
  days: PeriodDayDto[];
  hasPrivateNote: boolean;
  includeLongGap: boolean;
  createdAt: string;
  updatedAt: string;
}

interface PeriodRow {
  id: string;
  startDate: Date;
  endDate: Date | null;
  privateNoteEncrypted: string | null;
  includeLongGap: boolean;
  createdAt: Date;
  updatedAt: Date;
  days: Array<{ date: Date; flowLevel: FlowLevel | null }>;
}

function toBaseDto(period: PeriodRow): Omit<PeriodDto, "privateNote"> {
  return {
    id: period.id,
    startDate: formatUtcDateToIso(period.startDate),
    endDate: period.endDate ? formatUtcDateToIso(period.endDate) : null,
    days: period.days.map((day) => ({
      date: formatUtcDateToIso(day.date),
      flowLevel: day.flowLevel,
    })),
    includeLongGap: period.includeLongGap,
    createdAt: period.createdAt.toISOString(),
    updatedAt: period.updatedAt.toISOString(),
  };
}

function toDto(period: PeriodRow, privateNote: string | null): PeriodDto {
  return { ...toBaseDto(period), privateNote };
}

function toSummaryDto(period: PeriodRow): PeriodSummaryDto {
  return {
    ...toBaseDto(period),
    hasPrivateNote: period.privateNoteEncrypted !== null,
  };
}

function parseRequiredIso(value: string): Date {
  const date = parseIsoDateToUtc(value);
  if (!date) {
    throw new PeriodValidationError();
  }
  return date;
}

/**
 * Only days with an explicit flow level become `PeriodDay` rows: `null` is the
 * default "had flow", so storing it would be noise. `NO_FLOW` must still be
 * written because it overrides that default.
 */
function buildDayData(
  days: readonly PeriodDayInput[] | undefined,
): Array<{ date: Date; flowLevel: FlowLevel }> {
  const rows: Array<{ date: Date; flowLevel: FlowLevel }> = [];
  if (!days) {
    return rows;
  }
  for (const day of days) {
    if (day.flowLevel === null) {
      continue;
    }
    rows.push({
      date: parseRequiredIso(day.date),
      flowLevel: day.flowLevel,
    });
  }
  return rows;
}

function assertDaysWithinRange(
  days: readonly PeriodDayInput[],
  startIso: string,
  endIso: string | null,
): void {
  for (const day of days) {
    if (day.date < startIso) {
      throw new PeriodValidationError();
    }
    if (endIso !== null) {
      if (day.date > endIso) {
        throw new PeriodValidationError();
      }
      continue;
    }
    if (diffIsoDaysInclusive(startIso, day.date) > MAX_PERIOD_DAYS) {
      throw new PeriodValidationError();
    }
  }
}

function extractPostgresErrorCode(error: unknown): string | undefined {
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
    if (candidate === "23P01" || candidate === "23514") {
      return candidate;
    }
    const match = candidate.match(/\b(23P01|23514)\b/);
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

function prismaErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

/**
 * Converts database failures into domain errors. Raw Prisma/Postgres messages
 * (which can embed SQL and values) never escape the service layer. Encryption
 * failures pass through so config/decrypt problems surface as 500s without
 * leaking key material or plaintext.
 */
function mapPrismaError(error: unknown): Error {
  if (
    error instanceof PeriodNotFoundError ||
    error instanceof PeriodOverlapError ||
    error instanceof PeriodValidationError
  ) {
    return error;
  }

  if (error instanceof EncryptionError || error instanceof EncryptionConfigError) {
    return error;
  }

  const code = extractPostgresErrorCode(error);
  if (code === "23P01" || mentions(error, "Period_no_overlap_per_user")) {
    return new PeriodOverlapError();
  }
  if (code === "23514" || mentions(error, "Period_endDate_gte_startDate_check")) {
    return new PeriodValidationError();
  }

  const prismaCode = prismaErrorCode(error);
  if (prismaCode === "P2025") {
    // The row vanished between the read and the write (concurrent delete).
    return new PeriodNotFoundError();
  }
  if (prismaCode === "P2002") {
    // Unique/overlap collision on a concurrent write.
    return new PeriodOverlapError();
  }

  return new Error("Database operation failed.");
}

/**
 * History list path. Returns only summary metadata (`hasPrivateNote`), so no
 * DEK is unwrapped and no note plaintext is ever materialised here.
 */
export async function listPeriodsForUser(
  userId: string,
): Promise<PeriodSummaryDto[]> {
  const periods = await db.period.findMany({
    where: { userId },
    orderBy: [{ startDate: "desc" }, { createdAt: "desc" }],
    include: { days: { orderBy: { date: "asc" } } },
  });

  return periods.map(toSummaryDto);
}

export async function getPeriodForUser(
  userId: string,
  periodId: string,
): Promise<PeriodDto> {
  const period = await db.period.findFirst({
    where: { id: periodId, userId },
    include: { days: { orderBy: { date: "asc" } } },
  });

  if (!period) {
    throw new PeriodNotFoundError();
  }

  const privateNote = period.privateNoteEncrypted
    ? await decryptPrivateNote(
        db,
        userId,
        period.id,
        period.privateNoteEncrypted,
      )
    : null;

  return toDto(period, privateNote);
}

export async function createPeriodForUser(
  userId: string,
  input: CreatePeriodInput,
): Promise<PeriodDto> {
  // The ID is generated before encryption because it is part of the note AAD.
  const periodId = randomUUID();
  const privateNote = input.privateNote ?? null;
  const privateNoteEncrypted =
    privateNote === null
      ? null
      : await encryptPrivateNote(db, userId, periodId, privateNote);

  const startDate = parseRequiredIso(input.startDate);
  const endDate = input.endDate ? parseRequiredIso(input.endDate) : null;
  const days = buildDayData(input.days);

  try {
    const period = await db.$transaction((tx) =>
      tx.period.create({
        data: {
          id: periodId,
          userId,
          startDate,
          endDate,
          privateNoteEncrypted,
          includeLongGap: input.includeLongGap ?? false,
          days: { create: days },
        },
        include: { days: { orderBy: { date: "asc" } } },
      }),
    );

    return toDto(period, privateNote);
  } catch (error) {
    throw mapPrismaError(error);
  }
}

/**
 * Re-asks for the override on the period that immediately follows `afterDate`.
 * The condition lives in the WHERE clause on purpose: a read-then-write would
 * race a concurrent confirmation and clobber it (or leave a stale one).
 */
async function resetFollowingOverride(
  tx: Prisma.TransactionClient,
  userId: string,
  afterDate: Date,
): Promise<void> {
  const following = await tx.period.findFirst({
    where: { userId, startDate: { gt: afterDate } },
    orderBy: { startDate: "asc" },
    select: { id: true },
  });

  if (!following) {
    return;
  }

  await tx.period.updateMany({
    where: { id: following.id, userId, includeLongGap: true },
    data: { includeLongGap: false },
  });
}

export async function updatePeriodForUser(
  userId: string,
  periodId: string,
  input: UpdatePeriodInput,
): Promise<PeriodDto> {
  try {
    // Ownership check happens on the top-level client *before* any note
    // encryption, so a missing/unowned period can never mint a DEK.
    const existing = await db.period.findFirst({
      where: { id: periodId, userId },
      include: { days: true },
    });

    if (!existing) {
      throw new PeriodNotFoundError();
    }

    const nextStartDate =
      input.startDate !== undefined
        ? parseRequiredIso(input.startDate)
        : existing.startDate;
    const nextEndDate =
      input.endDate !== undefined
        ? input.endDate === null
          ? null
          : parseRequiredIso(input.endDate)
        : existing.endDate;

    const nextStartIso = formatUtcDateToIso(nextStartDate);
    const nextEndIso = nextEndDate ? formatUtcDateToIso(nextEndDate) : null;
    const startDateMoved =
      input.startDate !== undefined &&
      nextStartIso !== formatUtcDateToIso(existing.startDate);

    if (nextEndIso !== null) {
      if (nextEndIso < nextStartIso) {
        throw new PeriodValidationError();
      }
      if (diffIsoDaysInclusive(nextStartIso, nextEndIso) > MAX_PERIOD_DAYS) {
        throw new PeriodValidationError();
      }
    }

    if (input.days !== undefined) {
      assertDaysWithinRange(input.days, nextStartIso, nextEndIso);
    }

    // Encrypt outside the transaction. `getOrCreateUserDek` may attempt an
    // insert that loses a concurrent first-note race (P2002); running that
    // inside a Postgres transaction would abort the whole block (25P02).
    let nextPrivateNoteEncrypted: string | null | undefined;
    if (input.privateNote !== undefined) {
      nextPrivateNoteEncrypted =
        input.privateNote === null
          ? null
          : await encryptPrivateNote(db, userId, periodId, input.privateNote);
    }

    const updated = await db.$transaction(async (tx) => {
      // Re-check inside the transaction: a concurrent delete lands here as
      // P2025 on the update below, but bail early with a clean error.
      const stillExists = await tx.period.findFirst({
        where: { id: periodId, userId },
        select: { id: true },
      });
      if (!stillExists) {
        throw new PeriodNotFoundError();
      }

      const data: Prisma.PeriodUpdateInput = {
        startDate: nextStartDate,
        endDate: nextEndDate,
      };

      if (input.includeLongGap !== undefined) {
        data.includeLongGap = input.includeLongGap;
      } else if (startDateMoved) {
        // Moving a start date changes which gap the override described, so the
        // owner has to confirm the new gap instead of inheriting a stale one.
        data.includeLongGap = false;
      }

      if (startDateMoved) {
        // Still at the old start: the period that used to sit right after this
        // one now sits after a wider gap, so its confirmation is stale too.
        await resetFollowingOverride(tx, userId, existing.startDate);
      }

      if (input.days !== undefined) {
        await tx.periodDay.deleteMany({ where: { periodId } });

        const dayData = buildDayData(input.days);
        if (dayData.length > 0) {
          await tx.periodDay.createMany({
            data: dayData.map((day) => ({
              periodId,
              date: day.date,
              flowLevel: day.flowLevel,
            })),
          });
        }
      } else if (input.startDate !== undefined || input.endDate !== undefined) {
        // No explicit days: keep stored days that still fall inside the new range.
        const outsideRange = existing.days.filter((day) => {
          const iso = formatUtcDateToIso(day.date);
          if (iso < nextStartIso) {
            return true;
          }
          if (nextEndIso !== null) {
            return iso > nextEndIso;
          }
          return diffIsoDaysInclusive(nextStartIso, iso) > MAX_PERIOD_DAYS;
        });

        if (outsideRange.length > 0) {
          // Scope to this period as well as the ids: a cross-period id can
          // never be reachable from an unowned row.
          await tx.periodDay.deleteMany({
            where: {
              periodId,
              id: { in: outsideRange.map((day) => day.id) },
            },
          });
        }
      }

      if (nextPrivateNoteEncrypted !== undefined) {
        data.privateNoteEncrypted = nextPrivateNoteEncrypted;
      }

      const saved = await tx.period.update({
        where: { id: periodId, userId },
        data,
        include: { days: { orderBy: { date: "asc" } } },
      });

      if (startDateMoved) {
        // Now at the new start: the period that follows it sees a different
        // gap from the one the owner confirmed, so its override cannot stand.
        await resetFollowingOverride(tx, userId, nextStartDate);
      }

      return saved;
    });

    const privateNote =
      input.privateNote !== undefined
        ? input.privateNote
        : updated.privateNoteEncrypted
          ? await decryptPrivateNote(
              db,
              userId,
              periodId,
              updated.privateNoteEncrypted,
            )
          : null;

    return toDto(updated, privateNote);
  } catch (error) {
    throw mapPrismaError(error);
  }
}

/**
 * Boolean-only override path. It never decrypts `privateNoteEncrypted`, so no
 * DEK is unwrapped and the response can only ever report `hasPrivateNote`.
 */
export async function setPeriodIncludeLongGapForUser(
  userId: string,
  periodId: string,
  includeLongGap: boolean,
): Promise<PeriodSummaryDto> {
  try {
    const updated = await db.$transaction(async (tx) => {
      const result = await tx.period.updateMany({
        where: { id: periodId, userId },
        data: { includeLongGap },
      });

      if (result.count === 0) {
        throw new PeriodNotFoundError();
      }

      const period = await tx.period.findFirst({
        where: { id: periodId, userId },
        include: { days: { orderBy: { date: "asc" } } },
      });

      if (!period) {
        throw new PeriodNotFoundError();
      }

      return period;
    });

    return toSummaryDto(updated);
  } catch (error) {
    throw mapPrismaError(error);
  }
}

/**
 * Single-day flow path (Home's 1-tap strip). It reads only the date bounds, so
 * no DEK is unwrapped and the note ciphertext is never decrypted: the response
 * can only report `hasPrivateNote`.
 */
export async function upsertPeriodDayFlowForUser(
  userId: string,
  periodId: string,
  day: PeriodDayInput,
): Promise<PeriodSummaryDto> {
  try {
    const targetDate = parseRequiredIso(day.date);

    const updated = await db.$transaction(async (tx) => {
      const period = await tx.period.findFirst({
        where: { id: periodId, userId },
        select: {
          id: true,
          startDate: true,
          endDate: true,
          includeLongGap: true,
          createdAt: true,
          updatedAt: true,
          privateNoteEncrypted: true,
        },
      });

      if (!period) {
        throw new PeriodNotFoundError();
      }

      const periodStartIso = formatUtcDateToIso(period.startDate);
      const periodEndIso = period.endDate
        ? formatUtcDateToIso(period.endDate)
        : null;

      if (day.date < periodStartIso) {
        throw new PeriodValidationError();
      }
      if (periodEndIso !== null) {
        if (day.date > periodEndIso) {
          throw new PeriodValidationError();
        }
      } else if (
        diffIsoDaysInclusive(periodStartIso, day.date) > MAX_PERIOD_DAYS
      ) {
        throw new PeriodValidationError();
      }

      if (day.flowLevel === null) {
        // Absent row means "Had flow": clearing the level deletes the override
        // instead of storing `null`, which the column would read as no filter.
        await tx.periodDay.deleteMany({
          where: { periodId, date: targetDate },
        });
      } else {
        await tx.periodDay.upsert({
          where: { periodId_date: { periodId, date: targetDate } },
          create: { periodId, date: targetDate, flowLevel: day.flowLevel },
          update: { flowLevel: day.flowLevel },
        });
      }

      const reread = await tx.period.findFirst({
        where: { id: periodId, userId },
        include: { days: { orderBy: { date: "asc" } } },
      });

      if (!reread) {
        throw new PeriodNotFoundError();
      }

      return reread;
    });

    return toSummaryDto(updated);
  } catch (error) {
    throw mapPrismaError(error);
  }
}

export async function deletePeriodForUser(
  userId: string,
  periodId: string,
): Promise<void> {
  try {
    await db.$transaction(async (tx) => {
      const existing = await tx.period.findFirst({
        where: { id: periodId, userId },
        select: { id: true, startDate: true },
      });

      if (!existing) {
        throw new PeriodNotFoundError();
      }

      await tx.period.delete({ where: { id: periodId, userId } });

      // The deleted period widens the following gap, so a previously
      // confirmed override no longer describes it and must be re-confirmed.
      await resetFollowingOverride(tx, userId, existing.startDate);
    });
  } catch (error) {
    throw mapPrismaError(error);
  }
}

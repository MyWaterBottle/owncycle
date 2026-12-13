import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Guards the single-day flow path. The fake client honours `where` clauses
 * (including `userId`) instead of ignoring them, because ignoring them is
 * exactly how a cross-user write bug would stay hidden.
 */
const store = vi.hoisted(() => {
  type FlowLevel = "NO_FLOW" | "LIGHT" | "MEDIUM" | "HEAVY";

  interface PeriodRow {
    id: string;
    userId: string;
    startDate: Date;
    endDate: Date | null;
    privateNoteEncrypted: string | null;
    includeLongGap: boolean;
    createdAt: Date;
    updatedAt: Date;
  }

  interface DayRow {
    id: string;
    periodId: string;
    date: Date;
    flowLevel: FlowLevel | null;
  }

  interface Where {
    id?: string;
    userId?: string;
    periodId?: string;
    date?: Date;
  }

  interface QueryArgs {
    where?: Where;
    include?: { days?: unknown };
    select?: unknown;
    data?: unknown;
  }

  interface DayUpsertArgs {
    where: { periodId_date: { periodId: string; date: Date } };
    create: { periodId: string; date: Date; flowLevel: FlowLevel };
    update: { flowLevel: FlowLevel };
  }

  interface DbClient {
    period: {
      findFirst: (args?: QueryArgs) => Promise<unknown>;
    };
    periodDay: {
      deleteMany: (args: QueryArgs) => Promise<{ count: number }>;
      upsert: (args: DayUpsertArgs) => Promise<unknown>;
    };
    $transaction: (fn: (tx: DbClient) => Promise<unknown>) => Promise<unknown>;
  }

  const periods: PeriodRow[] = [];
  const days: DayRow[] = [];

  function toDate(iso: string): Date {
    return new Date(`${iso}T00:00:00.000Z`);
  }

  function matches(period: PeriodRow, where: Where | undefined): boolean {
    if (!where) {
      return true;
    }
    if (where.id !== undefined && period.id !== where.id) {
      return false;
    }
    if (where.userId !== undefined && period.userId !== where.userId) {
      return false;
    }
    return true;
  }

  function project(period: PeriodRow, include?: { days?: unknown }) {
    const row: Record<string, unknown> = { ...period };
    if (include?.days) {
      row.days = days
        .filter((day) => day.periodId === period.id)
        .sort((left, right) => left.date.getTime() - right.date.getTime())
        .map((day) => ({ ...day }));
    }
    return row;
  }

  const findFirst = vi.fn(async (args: QueryArgs = {}) => {
    const found = periods.find((period) => matches(period, args.where));
    return found ? project(found, args.include) : null;
  });

  const deleteMany = vi.fn(async (args: QueryArgs) => {
    const where = args.where ?? {};
    let count = 0;
    for (let index = days.length - 1; index >= 0; index -= 1) {
      const day = days[index];
      if (where.periodId !== undefined && day.periodId !== where.periodId) {
        continue;
      }
      if (
        where.date !== undefined &&
        day.date.getTime() !== where.date.getTime()
      ) {
        continue;
      }
      days.splice(index, 1);
      count += 1;
    }
    return { count };
  });

  const upsert = vi.fn(async (args: DayUpsertArgs) => {
    const { periodId, date } = args.where.periodId_date;
    const existing = days.find(
      (day) =>
        day.periodId === periodId && day.date.getTime() === date.getTime(),
    );
    if (existing) {
      existing.flowLevel = args.update.flowLevel;
      return { ...existing };
    }
    const row: DayRow = {
      id: `${periodId}-${date.toISOString().slice(0, 10)}`,
      periodId,
      date,
      flowLevel: args.create.flowLevel,
    };
    days.push(row);
    return { ...row };
  });

  const db: DbClient = {
    period: { findFirst },
    periodDay: { deleteMany, upsert },
    $transaction: async (fn) => fn(db),
  };

  function seed(input: {
    id: string;
    userId: string;
    startDate: string;
    endDate?: string | null;
    privateNoteEncrypted?: string | null;
    days?: Array<{ date: string; flowLevel: FlowLevel | null }>;
  }): void {
    periods.push({
      id: input.id,
      userId: input.userId,
      startDate: toDate(input.startDate),
      endDate: input.endDate ? toDate(input.endDate) : null,
      privateNoteEncrypted: input.privateNoteEncrypted ?? null,
      includeLongGap: false,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    (input.days ?? []).forEach((day, index) => {
      days.push({
        id: `${input.id}-day-${index}`,
        periodId: input.id,
        date: toDate(day.date),
        flowLevel: day.flowLevel,
      });
    });
  }

  function storedFlowLevels(periodId: string): Array<FlowLevel | null> {
    return days
      .filter((day) => day.periodId === periodId)
      .sort((left, right) => left.date.getTime() - right.date.getTime())
      .map((day) => day.flowLevel);
  }

  function reset(): void {
    periods.length = 0;
    days.length = 0;
    findFirst.mockClear();
    deleteMany.mockClear();
    upsert.mockClear();
  }

  return { db, seed, storedFlowLevels, reset, findFirst, upsert, deleteMany };
});

vi.mock("@/lib/db", () => ({ db: store.db }));

const encryptionMocks = vi.hoisted(() => ({
  decryptPrivateNote: vi.fn(async () => "plaintext note"),
  encryptPrivateNote: vi.fn(async () => "v1:iv:tag:ciphertext"),
}));

vi.mock("@/lib/encryption", () => ({
  decryptPrivateNote: encryptionMocks.decryptPrivateNote,
  encryptPrivateNote: encryptionMocks.encryptPrivateNote,
  EncryptionError: class EncryptionError extends Error {},
  EncryptionConfigError: class EncryptionConfigError extends Error {},
}));

import { addIsoDays } from "@/features/cycles/dates";
import { MAX_PERIOD_DAYS } from "@/features/cycles/period-schemas";
import {
  PeriodNotFoundError,
  PeriodValidationError,
  upsertPeriodDayFlowForUser,
} from "@/features/cycles/periods";

const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const STRANGER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

beforeEach(() => {
  store.reset();
  encryptionMocks.decryptPrivateNote.mockClear();
  encryptionMocks.encryptPrivateNote.mockClear();
});

describe("upsertPeriodDayFlowForUser", () => {
  it("writes one day and answers with a summary, never the note", async () => {
    store.seed({
      id: "owner-1",
      userId: OWNER,
      startDate: "2026-12-01",
      endDate: "2026-12-05",
      privateNoteEncrypted: "v1:iv:tag:ciphertext",
    });

    const summary = await upsertPeriodDayFlowForUser(OWNER, "owner-1", {
      date: "2026-12-02",
      flowLevel: "HEAVY",
    });

    expect(summary.hasPrivateNote).toBe(true);
    expect("privateNote" in summary).toBe(false);
    expect(summary.days).toEqual([
      { date: "2026-12-02", flowLevel: "HEAVY" },
    ]);
    expect(store.storedFlowLevels("owner-1")).toEqual(["HEAVY"]);
    // A flow tap never asks for the note, so no DEK is unwrapped.
    expect(encryptionMocks.decryptPrivateNote).not.toHaveBeenCalled();
    expect(store.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          periodId_date: {
            periodId: "owner-1",
            date: new Date("2026-12-02T00:00:00.000Z"),
          },
        },
      }),
    );
  });

  it("replaces an existing level for the same day", async () => {
    store.seed({
      id: "owner-1",
      userId: OWNER,
      startDate: "2026-12-01",
      endDate: "2026-12-05",
      days: [{ date: "2026-12-02", flowLevel: "LIGHT" }],
    });

    const summary = await upsertPeriodDayFlowForUser(OWNER, "owner-1", {
      date: "2026-12-02",
      flowLevel: "MEDIUM",
    });

    expect(store.storedFlowLevels("owner-1")).toEqual(["MEDIUM"]);
    expect(summary.days).toEqual([
      { date: "2026-12-02", flowLevel: "MEDIUM" },
    ]);
    expect(store.deleteMany).not.toHaveBeenCalled();
  });

  it("deletes the row when the level is cleared back to Had flow", async () => {
    store.seed({
      id: "owner-1",
      userId: OWNER,
      startDate: "2026-12-01",
      endDate: "2026-12-05",
      days: [
        { date: "2026-12-02", flowLevel: "NO_FLOW" },
        { date: "2026-12-03", flowLevel: "HEAVY" },
      ],
    });

    const summary = await upsertPeriodDayFlowForUser(OWNER, "owner-1", {
      date: "2026-12-02",
      flowLevel: null,
    });

    expect(store.deleteMany).toHaveBeenCalledWith({
      where: {
        periodId: "owner-1",
        date: new Date("2026-12-02T00:00:00.000Z"),
      },
    });
    expect(store.upsert).not.toHaveBeenCalled();
    // The other day is untouched and the cleared day carries no row any more.
    expect(summary.days).toEqual([
      { date: "2026-12-03", flowLevel: "HEAVY" },
    ]);
  });

  it("keeps stored days in ascending date order", async () => {
    store.seed({
      id: "owner-1",
      userId: OWNER,
      startDate: "2026-12-01",
      endDate: "2026-12-05",
      days: [
        { date: "2026-12-04", flowLevel: "LIGHT" },
        { date: "2026-12-02", flowLevel: "HEAVY" },
      ],
    });

    const summary = await upsertPeriodDayFlowForUser(OWNER, "owner-1", {
      date: "2026-12-03",
      flowLevel: "MEDIUM",
    });

    expect(summary.days.map((day) => day.date)).toEqual([
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
    ]);
  });

  it("rejects a day before the period starts", async () => {
    store.seed({
      id: "owner-1",
      userId: OWNER,
      startDate: "2026-12-01",
      endDate: "2026-12-05",
    });

    await expect(
      upsertPeriodDayFlowForUser(OWNER, "owner-1", {
        date: "2026-11-30",
        flowLevel: "LIGHT",
      }),
    ).rejects.toBeInstanceOf(PeriodValidationError);

    expect(store.upsert).not.toHaveBeenCalled();
    expect(store.deleteMany).not.toHaveBeenCalled();
  });

  it("rejects a day after a closed period ends", async () => {
    store.seed({
      id: "owner-1",
      userId: OWNER,
      startDate: "2026-12-01",
      endDate: "2026-12-05",
    });

    await expect(
      upsertPeriodDayFlowForUser(OWNER, "owner-1", {
        date: "2026-12-06",
        flowLevel: "LIGHT",
      }),
    ).rejects.toBeInstanceOf(PeriodValidationError);

    expect(store.upsert).not.toHaveBeenCalled();
  });

  it("accepts the last day of a closed period", async () => {
    store.seed({
      id: "owner-1",
      userId: OWNER,
      startDate: "2026-12-01",
      endDate: "2026-12-05",
    });

    const summary = await upsertPeriodDayFlowForUser(OWNER, "owner-1", {
      date: "2026-12-05",
      flowLevel: "NO_FLOW",
    });

    expect(summary.days).toEqual([
      { date: "2026-12-05", flowLevel: "NO_FLOW" },
    ]);
  });

  it("bounds an ongoing period to MAX_PERIOD_DAYS", async () => {
    const startDate = "2026-12-01";
    store.seed({
      id: "owner-1",
      userId: OWNER,
      startDate,
      endDate: null,
    });

    const lastAllowed = addIsoDays(startDate, MAX_PERIOD_DAYS - 1);
    const oneDayTooFar = addIsoDays(startDate, MAX_PERIOD_DAYS);

    const summary = await upsertPeriodDayFlowForUser(OWNER, "owner-1", {
      date: lastAllowed,
      flowLevel: "LIGHT",
    });
    expect(summary.days).toEqual([
      { date: lastAllowed, flowLevel: "LIGHT" },
    ]);

    await expect(
      upsertPeriodDayFlowForUser(OWNER, "owner-1", {
        date: oneDayTooFar,
        flowLevel: "LIGHT",
      }),
    ).rejects.toBeInstanceOf(PeriodValidationError);
  });

  it("refuses another account's period and writes nothing", async () => {
    store.seed({
      id: "owner-1",
      userId: OWNER,
      startDate: "2026-12-01",
      endDate: "2026-12-05",
    });

    await expect(
      upsertPeriodDayFlowForUser(STRANGER, "owner-1", {
        date: "2026-12-02",
        flowLevel: "HEAVY",
      }),
    ).rejects.toBeInstanceOf(PeriodNotFoundError);

    expect(store.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "owner-1", userId: STRANGER },
      }),
    );
    expect(store.upsert).not.toHaveBeenCalled();
    expect(store.deleteMany).not.toHaveBeenCalled();
    expect(store.storedFlowLevels("owner-1")).toEqual([]);
  });

  it("rejects an impossible day date before querying", async () => {
    await expect(
      upsertPeriodDayFlowForUser(OWNER, "owner-1", {
        date: "2026-02-31",
        flowLevel: "LIGHT",
      }),
    ).rejects.toBeInstanceOf(PeriodValidationError);

    expect(store.findFirst).not.toHaveBeenCalled();
  });
});

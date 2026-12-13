import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Guards the long-gap override reset rules at the service layer. The fake client
 * honours `where` clauses (including `userId`) instead of ignoring them, because
 * ignoring them is exactly how a cross-user reset bug would stay hidden.
 */
const store = vi.hoisted(() => {
  type FlowLevel = "LIGHT" | "MEDIUM" | "HEAVY" | null;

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
    flowLevel: FlowLevel;
  }

  interface Where {
    id?: string;
    userId?: string;
    startDate?: { gt?: Date };
    includeLongGap?: boolean;
  }

  interface QueryArgs {
    where?: Where;
    orderBy?: { startDate?: "asc" | "desc" };
    include?: { days?: unknown };
    select?: unknown;
    data?: Partial<PeriodRow>;
  }

  interface DbClient {
    period: {
      findFirst: (args?: QueryArgs) => Promise<unknown>;
      findMany: (args?: QueryArgs) => Promise<unknown[]>;
      create: (args?: QueryArgs) => Promise<unknown>;
      update: (args: QueryArgs) => Promise<unknown>;
      updateMany: (args: QueryArgs) => Promise<{ count: number }>;
      delete: (args: QueryArgs) => Promise<unknown>;
    };
    periodDay: {
      deleteMany: (args?: QueryArgs) => Promise<{ count: number }>;
      createMany: (args?: QueryArgs) => Promise<{ count: number }>;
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
    const gt = where.startDate?.gt;
    if (gt && period.startDate.getTime() <= gt.getTime()) {
      return false;
    }
    if (
      where.includeLongGap !== undefined &&
      period.includeLongGap !== where.includeLongGap
    ) {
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

  function notFound(): Error {
    return Object.assign(new Error("Record not found."), { code: "P2025" });
  }

  const findFirst = vi.fn(async (args: QueryArgs = {}) => {
    const ordered = [...periods].sort((left, right) => {
      const direction = args.orderBy?.startDate === "desc" ? -1 : 1;
      return (left.startDate.getTime() - right.startDate.getTime()) * direction;
    });
    const found = ordered.find((period) => matches(period, args.where));
    return found ? project(found, args.include) : null;
  });

  const findMany = vi.fn(async () => [] as unknown[]);

  const create = vi.fn(async (args: QueryArgs = {}) => {
    const data = args.data ?? {};
    const row: PeriodRow = {
      id: data.id ?? `generated-${periods.length}`,
      userId: data.userId ?? "",
      startDate: data.startDate as Date,
      endDate: data.endDate ?? null,
      privateNoteEncrypted: data.privateNoteEncrypted ?? null,
      includeLongGap: data.includeLongGap ?? false,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    };
    periods.push(row);
    return project(row, args.include);
  });

  const update = vi.fn(async (args: QueryArgs) => {
    const found = periods.find((period) => matches(period, args.where));
    if (!found) {
      throw notFound();
    }
    Object.assign(found, args.data ?? {});
    return project(found, args.include);
  });

  const updateMany = vi.fn(async (args: QueryArgs) => {
    const matched = periods.filter((period) => matches(period, args.where));
    for (const period of matched) {
      Object.assign(period, args.data ?? {});
    }
    return { count: matched.length };
  });

  const remove = vi.fn(async (args: QueryArgs) => {
    const index = periods.findIndex((period) => matches(period, args.where));
    if (index === -1) {
      throw notFound();
    }
    const [row] = periods.splice(index, 1);
    return { ...row };
  });

  const deleteDays = vi.fn(async () => ({ count: 0 }));
  const createDays = vi.fn(async () => ({ count: 0 }));

  const db: DbClient = {
    period: {
      findFirst,
      findMany,
      create,
      update,
      updateMany,
      delete: remove,
    },
    periodDay: {
      deleteMany: deleteDays,
      createMany: createDays,
    },
    $transaction: async (fn) => fn(db),
  };

  function seed(input: {
    id: string;
    userId: string;
    startDate: string;
    endDate?: string | null;
    includeLongGap?: boolean;
    privateNoteEncrypted?: string | null;
    days?: Array<{ date: string; flowLevel: FlowLevel }>;
  }): PeriodRow {
    const row: PeriodRow = {
      id: input.id,
      userId: input.userId,
      startDate: toDate(input.startDate),
      endDate: input.endDate ? toDate(input.endDate) : null,
      privateNoteEncrypted: input.privateNoteEncrypted ?? null,
      includeLongGap: input.includeLongGap ?? false,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    };
    periods.push(row);
    (input.days ?? []).forEach((day, index) => {
      days.push({
        id: `${input.id}-day-${index}`,
        periodId: input.id,
        date: toDate(day.date),
        flowLevel: day.flowLevel,
      });
    });
    return row;
  }

  function find(id: string): PeriodRow | undefined {
    return periods.find((period) => period.id === id);
  }

  function reset(): void {
    periods.length = 0;
    days.length = 0;
    findFirst.mockClear();
    findMany.mockClear();
    create.mockClear();
    update.mockClear();
    updateMany.mockClear();
    remove.mockClear();
    deleteDays.mockClear();
    createDays.mockClear();
  }

  return {
    db,
    seed,
    find,
    reset,
    findFirst,
    update,
    updateMany,
    remove,
  };
});

vi.mock("@/lib/db", () => ({ db: store.db }));

vi.mock("@/lib/encryption", () => ({
  decryptPrivateNote: vi.fn(async () => null),
  encryptPrivateNote: vi.fn(async () => "v1:iv:tag:ciphertext"),
  EncryptionError: class EncryptionError extends Error {},
  EncryptionConfigError: class EncryptionConfigError extends Error {},
}));

import {
  deletePeriodForUser,
  PeriodNotFoundError,
  setPeriodIncludeLongGapForUser,
  updatePeriodForUser,
} from "@/features/cycles/periods";

const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const STRANGER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

beforeEach(() => {
  store.reset();
});

describe("deletePeriodForUser override reset scoping", () => {
  it("resets only the owner's following period, never another user's", async () => {
    store.seed({
      id: "owner-1",
      userId: OWNER,
      startDate: "2026-11-01",
      endDate: "2026-11-05",
    });
    // Chronologically next after owner-1, but a different account. An unscoped
    // lookup would pick this row and clear the stranger's confirmation.
    store.seed({
      id: "stranger-1",
      userId: STRANGER,
      startDate: "2026-11-10",
      endDate: "2026-11-14",
      includeLongGap: true,
    });
    store.seed({
      id: "owner-2",
      userId: OWNER,
      startDate: "2026-11-20",
      endDate: "2026-11-24",
      includeLongGap: true,
    });

    await deletePeriodForUser(OWNER, "owner-1");

    expect(store.find("owner-1")).toBeUndefined();
    // The owner's own gap widened, so that confirmation must be re-asked.
    expect(store.find("owner-2")?.includeLongGap).toBe(false);
    expect(store.find("stranger-1")?.includeLongGap).toBe(true);

    expect(store.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          userId: OWNER,
          startDate: { gt: new Date("2026-11-01T00:00:00.000Z") },
        },
      }),
    );
    expect(store.update).not.toHaveBeenCalled();
    expect(store.updateMany).toHaveBeenCalledTimes(1);
    expect(store.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "owner-2", userId: OWNER, includeLongGap: true },
        data: { includeLongGap: false },
      }),
    );
  });

  it("refuses a stranger's delete and touches neither account", async () => {
    store.seed({
      id: "owner-1",
      userId: OWNER,
      startDate: "2026-11-01",
      endDate: "2026-11-05",
    });
    store.seed({
      id: "owner-2",
      userId: OWNER,
      startDate: "2026-11-10",
      endDate: "2026-11-14",
      includeLongGap: true,
    });

    await expect(
      deletePeriodForUser(STRANGER, "owner-1"),
    ).rejects.toBeInstanceOf(PeriodNotFoundError);

    expect(store.remove).not.toHaveBeenCalled();
    expect(store.update).not.toHaveBeenCalled();
    expect(store.updateMany).not.toHaveBeenCalled();
    expect(store.find("owner-1")).toBeDefined();
    expect(store.find("owner-2")?.includeLongGap).toBe(true);
  });

  it("skips the write when there is no following period to reset", async () => {
    store.seed({
      id: "owner-1",
      userId: OWNER,
      startDate: "2026-11-01",
      endDate: "2026-11-05",
    });
    store.seed({
      id: "owner-0",
      userId: OWNER,
      startDate: "2026-10-01",
      endDate: "2026-10-05",
      includeLongGap: true,
    });

    await deletePeriodForUser(OWNER, "owner-1");

    // The lookup is `startDate > deleted.startDate`, so an earlier period keeps
    // its override and no pointless write happens.
    expect(store.find("owner-0")?.includeLongGap).toBe(true);
    expect(store.update).not.toHaveBeenCalled();
    expect(store.updateMany).not.toHaveBeenCalled();
  });

  it("skips the write when the following period has no override set", async () => {
    store.seed({
      id: "owner-1",
      userId: OWNER,
      startDate: "2026-11-01",
      endDate: "2026-11-05",
    });
    store.seed({
      id: "owner-2",
      userId: OWNER,
      startDate: "2026-11-20",
      endDate: "2026-11-24",
    });

    await deletePeriodForUser(OWNER, "owner-1");

    // The reset is conditional, so the row is only touched when it has an
    // override: nothing to clear means nothing changes.
    expect(store.update).not.toHaveBeenCalled();
    expect(store.find("owner-2")?.includeLongGap).toBe(false);
    expect(store.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "owner-2", userId: OWNER, includeLongGap: true },
      }),
    );
  });
});

describe("updatePeriodForUser includeLongGap scoping", () => {
  it("rejects a stranger's PATCH and leaves the owner's flag alone", async () => {
    store.seed({
      id: "owner-1",
      userId: OWNER,
      startDate: "2026-11-01",
      endDate: "2026-11-05",
      includeLongGap: false,
    });

    await expect(
      updatePeriodForUser(STRANGER, "owner-1", { includeLongGap: true }),
    ).rejects.toBeInstanceOf(PeriodNotFoundError);

    expect(store.update).not.toHaveBeenCalled();
    expect(store.find("owner-1")?.includeLongGap).toBe(false);
    expect(store.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "owner-1", userId: STRANGER },
      }),
    );
  });

  it("sets the owner's own override without touching another account", async () => {
    store.seed({
      id: "owner-1",
      userId: OWNER,
      startDate: "2026-11-01",
      endDate: "2026-11-05",
    });
    store.seed({
      id: "stranger-1",
      userId: STRANGER,
      startDate: "2026-11-01",
      endDate: "2026-11-05",
      includeLongGap: true,
    });

    const updated = await updatePeriodForUser(OWNER, "owner-1", {
      includeLongGap: true,
    });

    expect(updated.includeLongGap).toBe(true);
    expect(store.find("owner-1")?.includeLongGap).toBe(true);
    expect(store.find("stranger-1")?.includeLongGap).toBe(true);
    expect(store.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "owner-1", userId: OWNER } }),
    );
  });

  it("resets the override when the start date moves, scoped to the owner", async () => {
    store.seed({
      id: "owner-1",
      userId: OWNER,
      startDate: "2026-11-01",
      endDate: "2026-11-05",
      includeLongGap: true,
    });
    store.seed({
      id: "stranger-1",
      userId: STRANGER,
      startDate: "2026-11-01",
      endDate: "2026-11-05",
      includeLongGap: true,
    });

    const updated = await updatePeriodForUser(OWNER, "owner-1", {
      startDate: "2026-11-02",
    });

    expect(updated.startDate).toBe("2026-11-02");
    expect(updated.includeLongGap).toBe(false);
    expect(store.find("stranger-1")?.includeLongGap).toBe(true);
    expect(store.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "owner-1", userId: OWNER },
        data: expect.objectContaining({ includeLongGap: false }),
      }),
    );
    // No other period of the owner exists, so there is nothing downstream.
    expect(store.updateMany).not.toHaveBeenCalled();
  });

  it("resets the following period's override when a start date moves", async () => {
    store.seed({
      id: "owner-1",
      userId: OWNER,
      startDate: "2026-11-01",
      endDate: "2026-11-01",
    });
    store.seed({
      id: "owner-2",
      userId: OWNER,
      startDate: "2026-11-10",
      endDate: "2026-11-12",
    });
    store.seed({
      id: "owner-3",
      userId: OWNER,
      startDate: "2026-11-20",
      endDate: "2026-11-20",
      includeLongGap: true,
    });
    store.seed({
      id: "stranger-3",
      userId: STRANGER,
      startDate: "2026-11-20",
      endDate: "2026-11-20",
      includeLongGap: true,
    });

    await updatePeriodForUser(OWNER, "owner-2", { startDate: "2026-11-11" });

    expect(store.find("owner-3")?.includeLongGap).toBe(false);
    // The conditional write is always scoped to the owner.
    expect(store.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "owner-3", userId: OWNER, includeLongGap: true },
        data: { includeLongGap: false },
      }),
    );
    expect(store.find("stranger-3")?.includeLongGap).toBe(true);
  });

  it("keeps the override when the start date is sent unchanged", async () => {
    store.seed({
      id: "owner-1",
      userId: OWNER,
      startDate: "2026-11-01",
      endDate: "2026-11-05",
      includeLongGap: true,
    });

    const updated = await updatePeriodForUser(OWNER, "owner-1", {
      startDate: "2026-11-01",
      endDate: "2026-11-06",
    });

    // Re-sending the same date is not a move, so a confirmed gap stays confirmed.
    expect(updated.includeLongGap).toBe(true);
    expect(updated.endDate).toBe("2026-11-06");
  });

  it("keeps the override when an unrelated field changes", async () => {
    store.seed({
      id: "owner-1",
      userId: OWNER,
      startDate: "2026-11-01",
      endDate: "2026-11-05",
      includeLongGap: true,
    });

    const updated = await updatePeriodForUser(OWNER, "owner-1", {
      endDate: "2026-11-07",
    });

    expect(updated.includeLongGap).toBe(true);
  });
});

describe("setPeriodIncludeLongGapForUser scoping", () => {
  it("returns a summary with no note plaintext", async () => {
    store.seed({
      id: "owner-1",
      userId: OWNER,
      startDate: "2026-11-01",
      endDate: "2026-11-05",
      privateNoteEncrypted: "v1:iv:tag:ciphertext",
    });

    const summary = await setPeriodIncludeLongGapForUser(
      OWNER,
      "owner-1",
      true,
    );

    expect(summary.includeLongGap).toBe(true);
    expect(summary.hasPrivateNote).toBe(true);
    expect("privateNote" in summary).toBe(false);
    expect(store.find("owner-1")?.includeLongGap).toBe(true);
  });

  it("refuses a stranger's period and leaves the owner's flag alone", async () => {
    store.seed({
      id: "owner-1",
      userId: OWNER,
      startDate: "2026-11-01",
      endDate: "2026-11-05",
    });

    await expect(
      setPeriodIncludeLongGapForUser(STRANGER, "owner-1", true),
    ).rejects.toBeInstanceOf(PeriodNotFoundError);

    expect(store.find("owner-1")?.includeLongGap).toBe(false);
  });
});

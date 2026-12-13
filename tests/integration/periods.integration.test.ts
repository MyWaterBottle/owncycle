import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import {
  decryptPrivateNote,
  EncryptionConfigError,
  EncryptionError,
  loadKeyringFromEnv,
  rotateKek,
  type Keyring,
} from "@/lib/encryption";
import {
  createPeriodForUser,
  deletePeriodForUser,
  getPeriodForUser,
  listPeriodsForUser,
  PeriodNotFoundError,
  PeriodOverlapError,
  updatePeriodForUser,
  type PeriodDto,
} from "@/features/cycles/periods";

const requireApiSessionMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/session", () => ({
  requireApiSession: (...args: unknown[]) => requireApiSessionMock(...args),
}));

import {
  DELETE as deletePeriodRoute,
  PATCH as updatePeriodRoute,
} from "@/app/api/periods/[id]/route";

let userCounter = 0;

async function createUser(label = "Period User") {
  userCounter += 1;
  return db.user.create({
    data: {
      name: label,
      email: `periods-${Date.now()}-${userCounter}@example.com`,
      emailVerified: true,
    },
  });
}

function utcDate(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}

beforeEach(async () => {
  // User deletion cascades to Period, PeriodDay and UserEncryptionKey.
  await db.user.deleteMany();
  requireApiSessionMock.mockReset();
});

afterAll(async () => {
  await db.$disconnect();
});

describe("period CRUD on real Postgres", () => {
  it("round-trips encrypted notes and days, then deletes with cascade", async () => {
    const user = await createUser();
    const created = await createPeriodForUser(user.id, {
      startDate: "2026-11-01",
      endDate: "2026-11-05",
      days: [
        { date: "2026-11-01", flowLevel: "MEDIUM" },
        { date: "2026-11-02", flowLevel: null },
        { date: "2026-11-03", flowLevel: "HEAVY" },
      ],
      privateNote: "Cramps were mild.",
    });

    expect(created.startDate).toBe("2026-11-01");
    expect(created.endDate).toBe("2026-11-05");
    expect(created.days).toEqual([
      { date: "2026-11-01", flowLevel: "MEDIUM" },
      { date: "2026-11-03", flowLevel: "HEAVY" },
    ]);
    expect(created.privateNote).toBe("Cramps were mild.");

    const row = await db.period.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.privateNoteEncrypted).not.toBeNull();
    expect(row.privateNoteEncrypted).not.toBe("Cramps were mild.");
    expect(row.privateNoteEncrypted).toMatch(/^v1:/);

    const keyRow = await db.userEncryptionKey.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(keyRow.kekVersion).toBe("v1");
    expect(keyRow.wrappedDek).toMatch(/^v1:/);

    await expect(
      decryptPrivateNote(
        db,
        user.id,
        created.id,
        row.privateNoteEncrypted as string,
      ),
    ).resolves.toBe("Cramps were mild.");

    const fetched = await getPeriodForUser(user.id, created.id);
    expect(fetched.privateNote).toBe("Cramps were mild.");
    expect(fetched.days).toEqual(created.days);

    // A second, non-overlapping period keeps list ordering deterministic.
    const second = await createPeriodForUser(user.id, {
      startDate: "2026-11-10",
      endDate: "2026-11-12",
      privateNote: "Second note",
    });

    const listed = await listPeriodsForUser(user.id);
    expect(listed.map((period) => period.id)).toEqual([second.id, created.id]);
    expect(listed.map((period) => period.hasPrivateNote)).toEqual([true, true]);
    // The list projection must never expose the note or its ciphertext.
    const serialized = JSON.stringify(listed);
    expect(serialized).not.toContain("Second note");
    expect(serialized).not.toContain("Cramps were mild.");
    for (const summary of listed) {
      expect("privateNote" in summary).toBe(false);
    }

    await deletePeriodForUser(user.id, created.id);

    expect(await db.period.count({ where: { id: created.id } })).toBe(0);
    expect(await db.periodDay.count({ where: { periodId: created.id } })).toBe(
      0,
    );
    await expect(getPeriodForUser(user.id, created.id)).rejects.toBeInstanceOf(
      PeriodNotFoundError,
    );
  });

  it("round-trips NO_FLOW, each intensity, and the null had-flow default", async () => {
    const user = await createUser();
    const created = await createPeriodForUser(user.id, {
      startDate: "2026-11-01",
      endDate: "2026-11-05",
      days: [
        { date: "2026-11-01", flowLevel: null },
        { date: "2026-11-02", flowLevel: "NO_FLOW" },
        { date: "2026-11-03", flowLevel: "LIGHT" },
        { date: "2026-11-04", flowLevel: "MEDIUM" },
        { date: "2026-11-05", flowLevel: "HEAVY" },
      ],
    });

    // "Had flow" is the absence of a row, so only four rows are written.
    expect(created.days).toEqual([
      { date: "2026-11-02", flowLevel: "NO_FLOW" },
      { date: "2026-11-03", flowLevel: "LIGHT" },
      { date: "2026-11-04", flowLevel: "MEDIUM" },
      { date: "2026-11-05", flowLevel: "HEAVY" },
    ]);

    const rows = await db.periodDay.findMany({
      where: { periodId: created.id },
      orderBy: { date: "asc" },
      select: { flowLevel: true },
    });
    // NO_FLOW has to be stored: dropping it would turn the day back into
    // "had flow" on the next read.
    expect(rows.map((row) => row.flowLevel)).toEqual([
      "NO_FLOW",
      "LIGHT",
      "MEDIUM",
      "HEAVY",
    ]);

    await expect(
      getPeriodForUser(user.id, created.id),
    ).resolves.toMatchObject({ days: created.days });

    const listed = await listPeriodsForUser(user.id);
    expect(listed[0].days).toEqual(created.days);

    // Editing a day back to the default deletes the row instead of storing null.
    const cleared = await updatePeriodForUser(user.id, created.id, {
      days: [{ date: "2026-11-02", flowLevel: null }],
    });
    expect(cleared.days).toEqual([]);
    expect(await db.periodDay.count({ where: { periodId: created.id } })).toBe(
      0,
    );
  });

  it("re-encrypts with a fresh IV on edit and can clear the note", async () => {
    const user = await createUser();
    const created = await createPeriodForUser(user.id, {
      startDate: "2026-11-01",
      endDate: "2026-11-05",
      privateNote: "First note",
    });
    const before = await db.period.findUniqueOrThrow({
      where: { id: created.id },
    });

    const updated = await updatePeriodForUser(user.id, created.id, {
      privateNote: "Second note",
      endDate: "2026-11-06",
    });
    expect(updated.privateNote).toBe("Second note");
    expect(updated.endDate).toBe("2026-11-06");

    const after = await db.period.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(after.privateNoteEncrypted).not.toBe(before.privateNoteEncrypted);
    await expect(
      decryptPrivateNote(
        db,
        user.id,
        created.id,
        after.privateNoteEncrypted as string,
      ),
    ).resolves.toBe("Second note");

    const cleared = await updatePeriodForUser(user.id, created.id, {
      privateNote: null,
    });
    expect(cleared.privateNote).toBeNull();
    const clearedRow = await db.period.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(clearedRow.privateNoteEncrypted).toBeNull();
  });

  it("prunes days outside a shrunken range and replaces days when provided", async () => {
    const user = await createUser();
    const created = await createPeriodForUser(user.id, {
      startDate: "2026-11-01",
      endDate: "2026-11-05",
      days: [
        { date: "2026-11-01", flowLevel: "LIGHT" },
        { date: "2026-11-05", flowLevel: "HEAVY" },
      ],
    });

    const shrunk = await updatePeriodForUser(user.id, created.id, {
      startDate: "2026-11-05",
      endDate: "2026-11-05",
    });
    expect(shrunk.days).toEqual([{ date: "2026-11-05", flowLevel: "HEAVY" }]);

    const replaced = await updatePeriodForUser(user.id, created.id, {
      days: [{ date: "2026-11-05", flowLevel: "MEDIUM" }],
    });
    expect(replaced.days).toEqual([
      { date: "2026-11-05", flowLevel: "MEDIUM" },
    ]);

    const listed = await listPeriodsForUser(user.id);
    expect(listed).toHaveLength(1);
    expect(listed[0].hasPrivateNote).toBe(false);
    expect(JSON.stringify(listed)).not.toContain("privateNote");
  });
});

describe("Postgres EXCLUDE constraint", () => {
  it("rejects partial and boundary-day overlaps", async () => {
    const user = await createUser();
    await createPeriodForUser(user.id, {
      startDate: "2026-12-01",
      endDate: "2026-12-05",
    });

    await expect(
      createPeriodForUser(user.id, {
        startDate: "2026-12-04",
        endDate: "2026-12-08",
      }),
    ).rejects.toBeInstanceOf(PeriodOverlapError);

    // Shared boundary day (inclusive ranges) is an overlap.
    await expect(
      createPeriodForUser(user.id, {
        startDate: "2026-12-05",
        endDate: "2026-12-08",
      }),
    ).rejects.toBeInstanceOf(PeriodOverlapError);
  });

  it("treats an ongoing period as open-ended", async () => {
    const user = await createUser();
    await createPeriodForUser(user.id, {
      startDate: "2027-01-10",
      endDate: null,
    });

    await expect(
      createPeriodForUser(user.id, {
        startDate: "2027-02-01",
        endDate: "2027-02-03",
      }),
    ).rejects.toBeInstanceOf(PeriodOverlapError);

    await expect(
      createPeriodForUser(user.id, {
        startDate: "2027-01-12",
        endDate: null,
      }),
    ).rejects.toBeInstanceOf(PeriodOverlapError);

    // A fully historical period ending before the ongoing start is allowed.
    const historical = await createPeriodForUser(user.id, {
      startDate: "2026-12-01",
      endDate: "2026-12-05",
    });
    expect(historical.endDate).toBe("2026-12-05");
  });

  it("allows adjacent days and identical dates for different users", async () => {
    const user = await createUser();
    await createPeriodForUser(user.id, {
      startDate: "2026-12-01",
      endDate: "2026-12-05",
    });
    const adjacent = await createPeriodForUser(user.id, {
      startDate: "2026-12-06",
      endDate: "2026-12-10",
    });
    expect(adjacent.startDate).toBe("2026-12-06");

    const otherUser = await createUser("Other User");
    const sameDates = await createPeriodForUser(otherUser.id, {
      startDate: "2026-12-01",
      endDate: "2026-12-05",
    });
    expect(sameDates.id).not.toBe(adjacent.id);
  });

  it("serializes concurrent overlapping creates via the EXCLUDE constraint", async () => {
    const user = await createUser();

    const results = await Promise.allSettled([
      createPeriodForUser(user.id, {
        startDate: "2027-03-01",
        endDate: "2027-03-05",
      }),
      createPeriodForUser(user.id, {
        startDate: "2027-03-03",
        endDate: "2027-03-07",
      }),
    ]);

    const fulfilled = results.filter(
      (result): result is PromiseFulfilledResult<PeriodDto> =>
        result.status === "fulfilled",
    );
    const rejected = results.filter(
      (result): result is PromiseRejectedResult =>
        result.status === "rejected",
    );

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(PeriodOverlapError);
    expect(await db.period.count({ where: { userId: user.id } })).toBe(1);
  });

  it("rejects endDate < startDate directly at the database layer", async () => {
    const user = await createUser();

    await expect(
      db.period.create({
        data: {
          userId: user.id,
          startDate: utcDate("2026-12-10"),
          endDate: utcDate("2026-12-01"),
        },
      }),
    ).rejects.toThrow(/Period_endDate_gte_startDate_check|23514/);
  });
});

describe("ownership isolation", () => {
  it("hides another user's period from get, update, and delete", async () => {
    const owner = await createUser("Owner");
    const stranger = await createUser("Stranger");
    const period = await createPeriodForUser(owner.id, {
      startDate: "2026-11-01",
      endDate: "2026-11-05",
      privateNote: "Owner only",
    });

    await expect(
      getPeriodForUser(stranger.id, period.id),
    ).rejects.toBeInstanceOf(PeriodNotFoundError);

    await expect(
      updatePeriodForUser(stranger.id, period.id, { privateNote: "Hijacked" }),
    ).rejects.toBeInstanceOf(PeriodNotFoundError);

    await expect(
      deletePeriodForUser(stranger.id, period.id),
    ).rejects.toBeInstanceOf(PeriodNotFoundError);

    const intact = await getPeriodForUser(owner.id, period.id);
    expect(intact.privateNote).toBe("Owner only");
  });
});

describe("tamper resistance", () => {
  it("fails GCM auth when the stored ciphertext is tampered with", async () => {
    const user = await createUser();
    const created = await createPeriodForUser(user.id, {
      startDate: "2026-12-01",
      privateNote: "Private text",
    });
    const row = await db.period.findUniqueOrThrow({ where: { id: created.id } });
    const payload = row.privateNoteEncrypted as string;

    const [version, iv, tag, ciphertext] = payload.split(":");
    const bytes = Buffer.from(ciphertext, "base64");
    bytes[0] = bytes[0] ^ 0xff;
    const tampered = [version, iv, tag, bytes.toString("base64")].join(":");

    await expect(
      decryptPrivateNote(db, user.id, created.id, tampered),
    ).rejects.toBeInstanceOf(EncryptionError);
  });

  it("fails GCM auth when ciphertext is swapped between period rows", async () => {
    const user = await createUser();
    const first = await createPeriodForUser(user.id, {
      startDate: "2026-11-01",
      endDate: "2026-11-05",
      privateNote: "First note",
    });
    const second = await createPeriodForUser(user.id, {
      startDate: "2026-11-10",
      endDate: "2026-11-15",
      privateNote: "Second note",
    });

    const secondRow = await db.period.findUniqueOrThrow({
      where: { id: second.id },
    });

    // The ciphertext itself is authentic, but its AAD says it belongs to another row.
    await expect(
      decryptPrivateNote(
        db,
        user.id,
        first.id,
        secondRow.privateNoteEncrypted as string,
      ),
    ).rejects.toBeInstanceOf(EncryptionError);

    await db.period.update({
      where: { id: first.id },
      data: { privateNoteEncrypted: secondRow.privateNoteEncrypted },
    });

    await expect(getPeriodForUser(user.id, first.id)).rejects.toBeInstanceOf(
      EncryptionError,
    );
  });
});

describe("KEK rotation", () => {
  it("re-wraps the user DEK without touching period ciphertext or updatedAt", async () => {
    const user = await createUser();
    const created = await createPeriodForUser(user.id, {
      startDate: "2026-12-01",
      privateNote: "Rotate me",
    });

    const beforePeriod = await db.period.findUniqueOrThrow({
      where: { id: created.id },
    });
    const beforeKey = await db.userEncryptionKey.findUniqueOrThrow({
      where: { userId: user.id },
    });

    const envKeyring = loadKeyringFromEnv();
    const activeVersion = envKeyring.activeVersion;
    const activeKey = envKeyring.keys.get(activeVersion);
    expect(activeKey).toBeDefined();
    expect(beforeKey.kekVersion).toBe(activeVersion);

    const v2Key = Buffer.alloc(32, 0x42);
    const rotationKeyring: Keyring = {
      activeVersion: "v2",
      keys: new Map([
        [activeVersion, activeKey as Buffer],
        ["v2", v2Key],
      ]),
    };

    const result = await rotateKek(db, rotationKeyring);
    expect(result).toEqual({
      rotatedCount: 1,
      skippedCount: 0,
      activeVersion: "v2",
    });

    const afterPeriod = await db.period.findUniqueOrThrow({
      where: { id: created.id },
    });
    const afterKey = await db.userEncryptionKey.findUniqueOrThrow({
      where: { userId: user.id },
    });

    expect(afterPeriod.privateNoteEncrypted).toBe(
      beforePeriod.privateNoteEncrypted,
    );
    expect(afterPeriod.updatedAt.toISOString()).toBe(
      beforePeriod.updatedAt.toISOString(),
    );
    expect(afterKey.kekVersion).toBe("v2");
    expect(afterKey.wrappedDek).not.toBe(beforeKey.wrappedDek);

    const v2OnlyKeyring: Keyring = {
      activeVersion: "v2",
      keys: new Map([["v2", v2Key]]),
    };
    await expect(
      decryptPrivateNote(
        db,
        user.id,
        created.id,
        afterPeriod.privateNoteEncrypted as string,
        v2OnlyKeyring,
      ),
    ).resolves.toBe("Rotate me");

    // Running rotation again with the same active version is a no-op.
    const secondRun = await rotateKek(db, v2OnlyKeyring);
    expect(secondRun).toEqual({
      rotatedCount: 0,
      skippedCount: 1,
      activeVersion: "v2",
    });
  });
});

describe("concurrent first-note writes", () => {
  it("creates the user DEK once and both notes decrypt (M1 regression)", async () => {
    const user = await createUser();
    const first = await createPeriodForUser(user.id, {
      startDate: "2026-11-01",
      endDate: "2026-11-05",
    });
    const second = await createPeriodForUser(user.id, {
      startDate: "2026-11-10",
      endDate: "2026-11-15",
    });

    // Neither create needed a note, so no DEK exists yet.
    expect(
      await db.userEncryptionKey.count({ where: { userId: user.id } }),
    ).toBe(0);

    // Two concurrent first-note PATCHes race to create the DEK. The loser's
    // P2002 must not poison its transaction (25P02), so both must fulfil.
    const results = await Promise.allSettled([
      updatePeriodForUser(user.id, first.id, { privateNote: "one" }),
      updatePeriodForUser(user.id, second.id, { privateNote: "two" }),
    ]);

    expect(
      results.filter((result) => result.status === "rejected"),
    ).toHaveLength(0);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(
      2,
    );

    expect(
      await db.userEncryptionKey.count({ where: { userId: user.id } }),
    ).toBe(1);

    await expect(getPeriodForUser(user.id, first.id)).resolves.toMatchObject({
      privateNote: "one",
    });
    await expect(getPeriodForUser(user.id, second.id)).resolves.toMatchObject({
      privateNote: "two",
    });
  });
});

describe("HTTP route ownership", () => {
  it("returns 404 and leaves the row untouched for another user's session", async () => {
    const owner = await createUser("Owner");
    const stranger = await createUser("Stranger");
    const period = await createPeriodForUser(owner.id, {
      startDate: "2026-11-01",
      endDate: "2026-11-05",
      privateNote: "Owner only",
    });
    const before = await db.period.findUniqueOrThrow({
      where: { id: period.id },
    });

    requireApiSessionMock.mockResolvedValueOnce({
      ok: true,
      session: { user: { id: stranger.id } },
    });

    const patchResponse = await updatePeriodRoute(
      new Request(`http://localhost/api/periods/${period.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ privateNote: "Hijacked" }),
      }),
      { params: Promise.resolve({ id: period.id }) },
    );
    expect(patchResponse.status).toBe(404);
    expect(patchResponse.headers.get("Cache-Control")).toBe("no-store");
    expect(await patchResponse.json()).toEqual({ error: "Period not found" });

    requireApiSessionMock.mockResolvedValueOnce({
      ok: true,
      session: { user: { id: stranger.id } },
    });

    const deleteResponse = await deletePeriodRoute(
      new Request(`http://localhost/api/periods/${period.id}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: period.id }) },
    );
    expect(deleteResponse.status).toBe(404);
    expect(deleteResponse.headers.get("Cache-Control")).toBe("no-store");

    const after = await db.period.findUniqueOrThrow({
      where: { id: period.id },
    });
    expect(after.userId).toBe(owner.id);
    expect(after.privateNoteEncrypted).toBe(before.privateNoteEncrypted);
    await expect(getPeriodForUser(owner.id, period.id)).resolves.toMatchObject({
      privateNote: "Owner only",
    });
  });
});

describe("unset KEK keyring", () => {
  it("allows note-less periods but fails closed on notes", async () => {
    const user = await createUser();
    const plain = await createPeriodForUser(user.id, {
      startDate: "2026-11-01",
      endDate: "2026-11-05",
    });
    expect(plain.privateNote).toBeNull();
    expect(
      await db.userEncryptionKey.count({ where: { userId: user.id } }),
    ).toBe(0);

    const withNote = await createPeriodForUser(user.id, {
      startDate: "2026-11-10",
      endDate: "2026-11-15",
      privateNote: "Before unset",
    });

    try {
      vi.stubEnv("ENCRYPTION_KEK_ACTIVE_VERSION", "");
      vi.stubEnv("ENCRYPTION_KEK_KEYS", "");

      await expect(
        createPeriodForUser(user.id, {
          startDate: "2026-11-20",
          endDate: "2026-11-22",
          privateNote: "Should fail",
        }),
      ).rejects.toBeInstanceOf(EncryptionConfigError);

      await expect(
        getPeriodForUser(user.id, withNote.id),
      ).rejects.toBeInstanceOf(EncryptionConfigError);

      // Listing needs no key material: it only reports the note's presence.
      const summaries = await listPeriodsForUser(user.id);
      expect(
        summaries.find((summary) => summary.id === plain.id)?.hasPrivateNote,
      ).toBe(false);
      expect(
        summaries.find((summary) => summary.id === withNote.id)?.hasPrivateNote,
      ).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("long-gap override persistence", () => {
  it("defaults includeLongGap to false and round-trips an override", async () => {
    const user = await createUser();
    const created = await createPeriodForUser(user.id, {
      startDate: "2026-11-01",
      endDate: "2026-11-05",
    });

    expect(created.includeLongGap).toBe(false);
    const row = await db.period.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.includeLongGap).toBe(false);

    const overridden = await updatePeriodForUser(user.id, created.id, {
      includeLongGap: true,
    });
    expect(overridden.includeLongGap).toBe(true);

    const listed = await listPeriodsForUser(user.id);
    expect(listed[0].includeLongGap).toBe(true);

    const cleared = await updatePeriodForUser(user.id, created.id, {
      includeLongGap: false,
    });
    expect(cleared.includeLongGap).toBe(false);
  });

  it("resets the override when the start date moves without a new override", async () => {
    const user = await createUser();
    const created = await createPeriodForUser(user.id, {
      startDate: "2026-11-01",
      endDate: "2026-11-05",
      includeLongGap: true,
    });
    expect(created.includeLongGap).toBe(true);

    const moved = await updatePeriodForUser(user.id, created.id, {
      startDate: "2026-11-02",
    });
    expect(moved.startDate).toBe("2026-11-02");
    expect(moved.includeLongGap).toBe(false);

    const stillThere = await db.period.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(stillThere.includeLongGap).toBe(false);
  });

  it("resets overrides on both sides of a moved start date", async () => {
    const user = await createUser();
    const moved = await createPeriodForUser(user.id, {
      startDate: "2026-11-10",
      endDate: "2026-11-10",
    });
    const afterOldStart = await createPeriodForUser(user.id, {
      startDate: "2026-11-15",
      endDate: "2026-11-16",
      includeLongGap: true,
    });
    const afterNewStart = await createPeriodForUser(user.id, {
      startDate: "2026-11-25",
      endDate: "2026-11-26",
      includeLongGap: true,
    });

    await updatePeriodForUser(user.id, moved.id, {
      startDate: "2026-11-20",
      endDate: "2026-11-21",
    });

    // Both gaps next to the moved start changed, so neither confirmation can
    // stand: the period after the old start and the one after the new start.
    const oldNeighbour = await db.period.findUniqueOrThrow({
      where: { id: afterOldStart.id },
    });
    const newNeighbour = await db.period.findUniqueOrThrow({
      where: { id: afterNewStart.id },
    });
    expect(oldNeighbour.includeLongGap).toBe(false);
    expect(newNeighbour.includeLongGap).toBe(false);
  });

  it("leaves another user's following period untouched when a start date moves", async () => {
    const owner = await createUser("Owner");
    const stranger = await createUser("Stranger");
    const moved = await createPeriodForUser(owner.id, {
      startDate: "2026-11-10",
      endDate: "2026-11-14",
    });
    await createPeriodForUser(owner.id, {
      startDate: "2026-11-20",
      endDate: "2026-11-24",
      includeLongGap: true,
    });
    const strangerNext = await createPeriodForUser(stranger.id, {
      startDate: "2026-11-20",
      endDate: "2026-11-24",
      includeLongGap: true,
    });

    await updatePeriodForUser(owner.id, moved.id, {
      startDate: "2026-11-11",
    });

    const strangerRow = await db.period.findUniqueOrThrow({
      where: { id: strangerNext.id },
    });
    expect(strangerRow.includeLongGap).toBe(true);
    expect(
      await db.period.count({ where: { userId: owner.id, includeLongGap: true } }),
    ).toBe(0);
  });

  it("answers a boolean-only includeLongGap PATCH with a note-free summary", async () => {
    const user = await createUser();
    const created = await createPeriodForUser(user.id, {
      startDate: "2026-11-01",
      endDate: "2026-11-05",
      privateNote: "Owner only note",
    });

    requireApiSessionMock.mockResolvedValueOnce({
      ok: true,
      session: { user: { id: user.id } },
    });

    const response = await updatePeriodRoute(
      new Request(`http://localhost/api/periods/${created.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ includeLongGap: true }),
      }),
      { params: Promise.resolve({ id: created.id }) },
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body.period.includeLongGap).toBe(true);
    expect(body.period.hasPrivateNote).toBe(true);
    expect("privateNote" in body.period).toBe(false);
    expect(JSON.stringify(body)).not.toContain("Owner only note");

    const row = await db.period.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.includeLongGap).toBe(true);
    expect(row.privateNoteEncrypted).not.toBeNull();
  });

  it("keeps the override when an unrelated field changes", async () => {
    const user = await createUser();
    const created = await createPeriodForUser(user.id, {
      startDate: "2026-11-01",
      endDate: "2026-11-05",
      includeLongGap: true,
    });

    const updated = await updatePeriodForUser(user.id, created.id, {
      endDate: "2026-11-06",
    });
    expect(updated.includeLongGap).toBe(true);
  });

  it("clears the following period's override when a period is deleted", async () => {
    const user = await createUser();
    const first = await createPeriodForUser(user.id, {
      startDate: "2026-11-01",
      endDate: "2026-11-05",
    });
    const second = await createPeriodForUser(user.id, {
      startDate: "2026-11-10",
      endDate: "2026-11-14",
      includeLongGap: true,
    });
    expect(second.includeLongGap).toBe(true);

    await deletePeriodForUser(user.id, first.id);

    const afterDelete = await db.period.findUniqueOrThrow({
      where: { id: second.id },
    });
    // The preceding gap just widened, so the old confirmation cannot stand.
    expect(afterDelete.includeLongGap).toBe(false);
  });

  it("leaves an unrelated user's periods untouched when deleting", async () => {
    const owner = await createUser("Owner");
    const stranger = await createUser("Stranger");
    const first = await createPeriodForUser(owner.id, {
      startDate: "2026-11-01",
      endDate: "2026-11-05",
    });
    const second = await createPeriodForUser(owner.id, {
      startDate: "2026-11-10",
      endDate: "2026-11-14",
      includeLongGap: true,
    });
    await createPeriodForUser(stranger.id, {
      startDate: "2026-11-10",
      endDate: "2026-11-14",
      includeLongGap: true,
    });

    await expect(
      deletePeriodForUser(stranger.id, first.id),
    ).rejects.toBeInstanceOf(PeriodNotFoundError);

    const owned = await db.period.findUniqueOrThrow({
      where: { id: second.id },
    });
    expect(owned.includeLongGap).toBe(true);
    expect(
      await db.period.count({ where: { userId: owner.id, includeLongGap: true } }),
    ).toBe(1);
  });

  it("rejects a cross-user PATCH of includeLongGap with 404", async () => {
    const owner = await createUser("Owner");
    const stranger = await createUser("Stranger");
    const period = await createPeriodForUser(owner.id, {
      startDate: "2026-11-01",
      endDate: "2026-11-05",
    });

    requireApiSessionMock.mockResolvedValueOnce({
      ok: true,
      session: { user: { id: stranger.id } },
    });

    const response = await updatePeriodRoute(
      new Request(`http://localhost/api/periods/${period.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ includeLongGap: true }),
      }),
      { params: Promise.resolve({ id: period.id }) },
    );

    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toBe("no-store");

    const row = await db.period.findUniqueOrThrow({ where: { id: period.id } });
    expect(row.includeLongGap).toBe(false);
  });
});

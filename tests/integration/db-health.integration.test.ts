import { FlowLevel } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";

describe("isolated cycle_test PostgreSQL integration", () => {
  beforeEach(async () => {
    await db.verification.deleteMany();
    await db.periodDay.deleteMany();
    await db.period.deleteMany();
    await db.session.deleteMany();
    await db.account.deleteMany();
    await db.user.deleteMany();
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  it("connects exclusively to the isolated cycle_test database", async () => {
    const rows = await db.$queryRaw<Array<{ name: string }>>`
      SELECT current_database() AS "name"
    `;
    expect(rows[0]?.name).toBe("cycle_test");
  });

  it("cascades deletes from User to Period and PeriodDay on real Postgres", async () => {
    const user = await db.user.create({
      data: {
        name: "Test User",
        email: "integration-test@example.com",
        emailVerified: true,
      },
    });

    const period = await db.period.create({
      data: {
        userId: user.id,
        startDate: new Date("2026-10-01T00:00:00.000Z"),
        endDate: new Date("2026-10-04T00:00:00.000Z"),
        days: {
          create: [
            {
              date: new Date("2026-10-01T00:00:00.000Z"),
              flowLevel: FlowLevel.MEDIUM,
            },
            {
              date: new Date("2026-10-02T00:00:00.000Z"),
              flowLevel: FlowLevel.LIGHT,
            },
          ],
        },
      },
    });

    expect(
      await db.periodDay.count({ where: { periodId: period.id } }),
    ).toBe(2);

    await db.user.delete({ where: { id: user.id } });

    expect(await db.period.count({ where: { id: period.id } })).toBe(0);
    expect(
      await db.periodDay.count({ where: { periodId: period.id } }),
    ).toBe(0);
  });
});

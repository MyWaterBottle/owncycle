import { FlowLevel, PrismaClient } from "@prisma/client";
import { assertLocalDatabase } from "../src/lib/db-guard";

// Fail closed before connecting if DATABASE_URL or DIRECT_URL is non-local or prod.
assertLocalDatabase(process.env.DATABASE_URL);
if (process.env.DIRECT_URL) {
  assertLocalDatabase(process.env.DIRECT_URL);
}

const prisma = new PrismaClient();

/**
 * Seed with FAKE data only (AGENTS.md hard rule: no real health data
 * in tests, seeds or demos). Safe to re-run: it wipes and re-creates.
 */
async function main() {
  await prisma.verification.deleteMany();
  await prisma.periodDay.deleteMany();
  await prisma.period.deleteMany();
  await prisma.user.deleteMany();

  const user = await prisma.user.create({
    data: {
      name: "Demo User",
      email: "demo@example.com",
      emailVerified: true,
    },
  });

  const period = await prisma.period.create({
    data: {
      userId: user.id,
      startDate: new Date("2026-11-05"),
      endDate: new Date("2026-11-09"),
      days: {
        create: [
          { date: new Date("2026-11-05"), flowLevel: FlowLevel.HEAVY },
          { date: new Date("2026-11-06"), flowLevel: FlowLevel.MEDIUM },
          { date: new Date("2026-11-07") }, // flow never entered — nullable by design
        ],
      },
    },
  });

  // Read back through the relation: the ownership-check pattern the
  // API routes will use (find days only if they belong to this user).
  const days = await prisma.periodDay.findMany({
    where: { period: { userId: user.id } },
  });

  console.log(
    `Seeded user ${user.email}, period ${period.id.slice(0, 8)}, read back ${days.length} day records.`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

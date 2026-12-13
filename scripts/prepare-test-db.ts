import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { PrismaClient } from "@prisma/client";
import {
  assertTestDatabase,
  DEFAULT_TEST_DATABASE_URL,
} from "../src/lib/db-guard";

const require = createRequire(import.meta.url);

async function ensureTestDatabaseExists(testUrl: URL): Promise<void> {
  const dbName = testUrl.pathname.replace(/^\/+/, "");
  const adminUrl = new URL(testUrl.toString());
  adminUrl.pathname = "/postgres";
  adminUrl.searchParams.delete("schema");

  const adminPrisma = new PrismaClient({
    datasources: { db: { url: adminUrl.toString() } },
  });

  try {
    const rows = await adminPrisma.$queryRaw<Array<{ exists: boolean }>>`
      SELECT EXISTS (
        SELECT 1 FROM pg_database WHERE datname = ${dbName}
      ) AS "exists"
    `;

    if (!rows[0]?.exists) {
      // Local invariant: dbName must be strictly lowercase alphanumeric + `_test`.
      if (!/^[a-z0-9_]+_test$/.test(dbName)) {
        throw new Error(`Unsafe test database identifier: "${dbName}"`);
      }
      try {
        await adminPrisma.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
        console.log(`Created isolated test database "${dbName}".`);
      } catch (error) {
        // Ignore Postgres 42P04 (duplicate_database) if two runs race on first creation.
        const message = error instanceof Error ? error.message : "";
        if (!message.includes("42P04") && !message.includes("already exists")) {
          throw error;
        }
      }
    }
  } finally {
    await adminPrisma.$disconnect();
  }
}

async function main(): Promise<void> {
  const testDatabaseUrl =
    process.env.TEST_DATABASE_URL || DEFAULT_TEST_DATABASE_URL;
  const parsed = assertTestDatabase(testDatabaseUrl);

  await ensureTestDatabaseExists(parsed);

  const prismaCliPath = require.resolve("prisma/build/index.js");
  execFileSync(process.execPath, [prismaCliPath, "migrate", "deploy"], {
    stdio: "inherit",
    env: {
      ...process.env,
      DATABASE_URL: testDatabaseUrl,
      DIRECT_URL: testDatabaseUrl,
    },
  });
}

main().catch((error) => {
  const message =
    error instanceof Error ? error.message : "Unknown database preparation error";
  console.error(`Failed to prepare isolated test database: ${message}`);
  process.exit(1);
});

const LOCAL_DB_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const SAFE_TEST_DB_NAME = /^[a-z0-9_]+_test$/;

export const DEFAULT_TEST_DATABASE_URL =
  "postgresql://cycle:cycle@127.0.0.1:5432/cycle_test?schema=public";

/**
 * Ensures a database URL points strictly to a local Postgres instance and
 * refuses to run in production. Used to guard destructive scripts (`db:seed`).
 */
export function assertLocalDatabase(
  databaseUrl: string | undefined,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): URL {
  if (nodeEnv === "production") {
    throw new Error(
      "Refusing to run destructive database operation when NODE_ENV is production.",
    );
  }

  if (!databaseUrl || databaseUrl.trim().length === 0) {
    throw new Error("DATABASE_URL is not set.");
  }

  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new Error("DATABASE_URL is not a valid URL.");
  }

  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    throw new Error(
      `Unsupported database protocol "${parsed.protocol}". Expected postgres:// or postgresql://.`,
    );
  }

  const host = parsed.hostname.toLowerCase();
  if (!LOCAL_DB_HOSTS.has(host)) {
    throw new Error(
      `Refusing to run against non-local database host "${host}". Only localhost, 127.0.0.1, or ::1 are allowed.`,
    );
  }

  return parsed;
}

/**
 * Stricter guard for integration tests: requires a local Postgres host AND a
 * dedicated test database name ending in `_test` (e.g. `cycle_test`) so tests
 * can never touch production OR the local `cycle` dev database.
 */
export function assertTestDatabase(
  databaseUrl: string | undefined,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): URL {
  const parsed = assertLocalDatabase(databaseUrl, nodeEnv);
  const dbName = parsed.pathname.replace(/^\/+/, "");

  if (!SAFE_TEST_DB_NAME.test(dbName)) {
    throw new Error(
      `Refusing to run integration tests against database "${dbName || "(empty)"}". Database name must match /^[a-z0-9_]+_test$/ (e.g. cycle_test).`,
    );
  }

  return parsed;
}

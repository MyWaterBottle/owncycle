import { describe, expect, it } from "vitest";
import { assertLocalDatabase, assertTestDatabase } from "@/lib/db-guard";

describe("assertLocalDatabase", () => {
  it("allows localhost, 127.0.0.1, and IPv6 ::1 Postgres URLs outside production", () => {
    expect(
      assertLocalDatabase(
        "postgresql://cycle:cycle@localhost:5432/cycle?schema=public",
        "development",
      ).hostname,
    ).toBe("localhost");

    expect(
      assertLocalDatabase(
        "postgres://cycle:cycle@127.0.0.1:5432/cycle",
        undefined,
      ).hostname,
    ).toBe("127.0.0.1");

    expect(
      assertLocalDatabase("postgresql://cycle:cycle@[::1]:5432/cycle", "test")
        .hostname,
    ).toBe("[::1]");
  });

  it("refuses when NODE_ENV is production even for localhost", () => {
    expect(() =>
      assertLocalDatabase(
        "postgresql://cycle:cycle@localhost:5432/cycle",
        "production",
      ),
    ).toThrow(/production/i);
  });

  it("refuses remote Neon / cloud hosts even when NODE_ENV is unset", () => {
    expect(() =>
      assertLocalDatabase(
        "postgresql://neondb_owner:secret@ep-cool-rain-12345-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require",
        undefined,
      ),
    ).toThrow(/non-local database host/i);
  });

  it("refuses lookalike, trailing-dot, or Unix-socket empty hostnames", () => {
    expect(() =>
      assertLocalDatabase(
        "postgresql://user:pass@localhost.evil.example:5432/cycle",
        "development",
      ),
    ).toThrow(/non-local database host/i);

    expect(() =>
      assertLocalDatabase(
        "postgresql://user:pass@localhost.:5432/cycle",
        "development",
      ),
    ).toThrow(/non-local database host/i);

    expect(() =>
      assertLocalDatabase(
        "postgresql:///cycle_test?host=/var/run/postgresql",
        "development",
      ),
    ).toThrow(/non-local database host/i);
  });

  it("refuses missing, blank, malformed, or non-Postgres URLs", () => {
    expect(() => assertLocalDatabase(undefined, "development")).toThrow(
      /not set/i,
    );
    expect(() => assertLocalDatabase("   ", "development")).toThrow(/not set/i);
    expect(() => assertLocalDatabase("not-a-url", "development")).toThrow(
      /valid URL/i,
    );
    expect(() =>
      assertLocalDatabase("mysql://cycle:cycle@localhost:3306/cycle", "test"),
    ).toThrow(/Unsupported database protocol/i);
    expect(() =>
      assertLocalDatabase(
        "prisma+postgres://accelerate.prisma-data.net/?api_key=demo",
        "development",
      ),
    ).toThrow(/Unsupported database protocol/i);
  });
});

describe("assertTestDatabase", () => {
  it("allows local Postgres URLs whose database name ends with _test", () => {
    expect(
      assertTestDatabase(
        "postgresql://cycle:cycle@127.0.0.1:5432/cycle_test?schema=public",
        "test",
      ).pathname,
    ).toBe("/cycle_test");
  });

  it("refuses local dev database (cycle) so tests cannot wipe dev data", () => {
    expect(() =>
      assertTestDatabase(
        "postgresql://cycle:cycle@localhost:5432/cycle?schema=public",
        "test",
      ),
    ).toThrow(/_test/);
  });

  it("refuses empty, uppercase, or unsafe database names", () => {
    expect(() =>
      assertTestDatabase("postgresql://cycle:cycle@127.0.0.1:5432/", "test"),
    ).toThrow(/_test/);

    expect(() =>
      assertTestDatabase(
        "postgresql://cycle:cycle@127.0.0.1:5432/Cycle_Test",
        "test",
      ),
    ).toThrow(/_test/);

    expect(() =>
      assertTestDatabase(
        "postgresql://cycle:cycle@127.0.0.1:5432/cycle-test;DROP_test",
        "test",
      ),
    ).toThrow(/_test/);
  });

  it("refuses non-local hosts even if database name ends with _test", () => {
    expect(() =>
      assertTestDatabase(
        "postgresql://user:pass@ep-prod.aws.neon.tech/cycle_test",
        "test",
      ),
    ).toThrow(/non-local database host/i);
  });
});

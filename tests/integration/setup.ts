import {
  assertTestDatabase,
  DEFAULT_TEST_DATABASE_URL,
} from "@/lib/db-guard";

// Always force integration tests onto the isolated *_test database — never
// fall back to DATABASE_URL from .env.
const testDatabaseUrl =
  process.env.TEST_DATABASE_URL || DEFAULT_TEST_DATABASE_URL;

assertTestDatabase(testDatabaseUrl);

process.env.DATABASE_URL = testDatabaseUrl;
process.env.DIRECT_URL = testDatabaseUrl;

// Test-only Envelope Encryption KEK keyring for integration tests.
if (!process.env.ENCRYPTION_KEK_ACTIVE_VERSION) {
  process.env.ENCRYPTION_KEK_ACTIVE_VERSION = "v1";
}
if (!process.env.ENCRYPTION_KEK_KEYS) {
  process.env.ENCRYPTION_KEK_KEYS = JSON.stringify({
    v1: "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20",
  });
}

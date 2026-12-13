-- Auto-create the isolated test database on fresh Docker Postgres volumes.
-- Existing local volumes are handled idempotently by scripts/prepare-test-db.ts.
CREATE DATABASE cycle_test;

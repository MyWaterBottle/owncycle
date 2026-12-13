-- CreateEnum
CREATE TYPE "AuditAction" AS ENUM ('INVITE_ACCEPTED', 'PREFERENCES_UPDATED', 'PARTNER_REVOKED', 'PARTNER_VIEWED_SUMMARY', 'PARTNER_VIEWED_DETAIL');

-- CreateTable
CREATE TABLE "SharingPreferences" (
    "id" TEXT NOT NULL,
    "relationshipId" TEXT NOT NULL,
    "shareCycleTiming" BOOLEAN NOT NULL DEFAULT false,
    "shareHeavyFlowHeadsUp" BOOLEAN NOT NULL DEFAULT false,
    "shareDetailView" BOOLEAN NOT NULL DEFAULT false,
    "shareDetailDates" BOOLEAN NOT NULL DEFAULT false,
    "shareDetailFlow" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SharingPreferences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "relationshipId" TEXT,
    "action" "AuditAction" NOT NULL,
    "sequence" INTEGER NOT NULL,
    "prevHash" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SharingPreferences_relationshipId_key" ON "SharingPreferences"("relationshipId");

-- CreateIndex
CREATE UNIQUE INDEX "AuditEvent_ownerId_sequence_key" ON "AuditEvent"("ownerId", "sequence");

-- CreateIndex
CREATE INDEX "AuditEvent_ownerId_createdAt_idx" ON "AuditEvent"("ownerId", "createdAt");

-- AddForeignKey
ALTER TABLE "SharingPreferences" ADD CONSTRAINT "SharingPreferences_relationshipId_fkey" FOREIGN KEY ("relationshipId") REFERENCES "PartnerRelationship"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Defense in depth for the hash chain: the service computes these values, but
-- a malformed row must never be storable even if a future code path forgets.
ALTER TABLE "AuditEvent"
  ADD CONSTRAINT "AuditEvent_sequence_positive"
  CHECK ("sequence" >= 1);

ALTER TABLE "AuditEvent"
  ADD CONSTRAINT "AuditEvent_hash_format"
  CHECK ("hash" ~ '^[0-9a-f]{64}$');

ALTER TABLE "AuditEvent"
  ADD CONSTRAINT "AuditEvent_prevHash_format"
  CHECK ("prevHash" = 'GENESIS' OR "prevHash" ~ '^[0-9a-f]{64}$');

-- Backfill default-OFF preferences for relationships that predate this table.
INSERT INTO "SharingPreferences" ("id", "relationshipId", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, r."id", NOW(), NOW()
FROM "PartnerRelationship" r
LEFT JOIN "SharingPreferences" p ON p."relationshipId" = r."id"
WHERE p."id" IS NULL;

-- AlterTable
ALTER TABLE "Period" ADD COLUMN     "privateNoteEncrypted" TEXT;

-- CreateTable
CREATE TABLE "UserEncryptionKey" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "wrappedDek" TEXT NOT NULL,
    "kekVersion" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rotatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserEncryptionKey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "UserEncryptionKey_userId_key" ON "UserEncryptionKey"("userId");

-- AddForeignKey
ALTER TABLE "UserEncryptionKey" ADD CONSTRAINT "UserEncryptionKey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Enable btree_gist so EXCLUDE USING gist can combine scalar equality ("userId" WITH =)
-- with date range overlap (daterange(...) WITH &&).
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Defense in depth: reject endDate < startDate at the database engine layer.
ALTER TABLE "Period"
  ADD CONSTRAINT "Period_endDate_gte_startDate_check"
  CHECK ("endDate" IS NULL OR "endDate" >= "startDate");

-- Prevent overlapping periods per user at the database layer (safe under concurrency).
-- Inclusive bounds '[]' treat shared boundary days (e.g. Dec 1-5 vs Dec 5-8) as overlapping
-- while adjacent days (Dec 1-5 vs Dec 6-10) do not overlap.
-- A NULL endDate represents an ongoing period: daterange(startDate, NULL, '[]') yields
-- [startDate,), blocking a second ongoing period or any future period while still
-- allowing retroactive historical periods ending strictly before startDate.
ALTER TABLE "Period"
  ADD CONSTRAINT "Period_no_overlap_per_user"
  EXCLUDE USING gist (
    "userId" WITH =,
    daterange("startDate", "endDate", '[]') WITH &&
  );

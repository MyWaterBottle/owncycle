-- CreateTable
CREATE TABLE "PartnerInvitation" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "label" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "acceptedByUserId" TEXT,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PartnerInvitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartnerRelationship" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "invitationId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "PartnerRelationship_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PartnerInvitation_tokenHash_key" ON "PartnerInvitation"("tokenHash");

-- CreateIndex
CREATE INDEX "PartnerInvitation_ownerId_createdAt_idx" ON "PartnerInvitation"("ownerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerRelationship_invitationId_key" ON "PartnerRelationship"("invitationId");

-- CreateIndex
CREATE INDEX "PartnerRelationship_ownerId_revokedAt_idx" ON "PartnerRelationship"("ownerId", "revokedAt");

-- CreateIndex
CREATE INDEX "PartnerRelationship_partnerId_revokedAt_idx" ON "PartnerRelationship"("partnerId", "revokedAt");

-- AddForeignKey
ALTER TABLE "PartnerInvitation" ADD CONSTRAINT "PartnerInvitation_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartnerInvitation" ADD CONSTRAINT "PartnerInvitation_acceptedByUserId_fkey" FOREIGN KEY ("acceptedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartnerRelationship" ADD CONSTRAINT "PartnerRelationship_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartnerRelationship" ADD CONSTRAINT "PartnerRelationship_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartnerRelationship" ADD CONSTRAINT "PartnerRelationship_invitationId_fkey" FOREIGN KEY ("invitationId") REFERENCES "PartnerInvitation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Defense in depth at the database layer (safe under concurrency).
-- A partial unique index allows revoked links to be kept for the owner's audit
-- trail while guaranteeing at most one *active* link per (owner, partner) pair.
ALTER TABLE "PartnerRelationship"
  ADD CONSTRAINT "PartnerRelationship_no_self_link"
  CHECK ("ownerId" <> "partnerId");

CREATE UNIQUE INDEX "PartnerRelationship_active_owner_partner_key"
  ON "PartnerRelationship" ("ownerId", "partnerId")
  WHERE "revokedAt" IS NULL;

ALTER TABLE "PartnerInvitation"
  ADD CONSTRAINT "PartnerInvitation_no_self_accept"
  CHECK ("acceptedByUserId" IS NULL OR "acceptedByUserId" <> "ownerId");

-- An accepted invite can never also be revoked: the two states contradict.
ALTER TABLE "PartnerInvitation"
  ADD CONSTRAINT "PartnerInvitation_not_accepted_and_revoked"
  CHECK (NOT ("acceptedAt" IS NOT NULL AND "revokedAt" IS NOT NULL));

-- CreateTable
CREATE TABLE "ReminderPreferences" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "upcomingEnabled" BOOLEAN NOT NULL DEFAULT true,
    "upcomingLeadDays" INTEGER NOT NULL DEFAULT 2,
    "lateEnabled" BOOLEAN NOT NULL DEFAULT true,
    "showReminderDetails" BOOLEAN NOT NULL DEFAULT false,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "preferredHourLocal" INTEGER NOT NULL DEFAULT 12,
    "lastUpcomingWindowKey" TEXT,
    "lastLateWindowKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReminderPreferences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PushSubscription" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "deviceLabel" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PushSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReminderPreferences_userId_key" ON "ReminderPreferences"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "PushSubscription_endpoint_key" ON "PushSubscription"("endpoint");

-- CreateIndex
CREATE INDEX "PushSubscription_userId_idx" ON "PushSubscription"("userId");

-- AddForeignKey
ALTER TABLE "ReminderPreferences" ADD CONSTRAINT "ReminderPreferences_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Bounded values are enforced by Postgres too, so a future code path cannot
-- store a reminder schedule the engine would read as out of range.
ALTER TABLE "ReminderPreferences"
  ADD CONSTRAINT "ReminderPreferences_upcomingLeadDays_range"
  CHECK ("upcomingLeadDays" >= 1 AND "upcomingLeadDays" <= 5);

ALTER TABLE "ReminderPreferences"
  ADD CONSTRAINT "ReminderPreferences_preferredHourLocal_range"
  CHECK ("preferredHourLocal" >= 0 AND "preferredHourLocal" <= 23);

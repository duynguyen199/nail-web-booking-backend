-- AlterTable
ALTER TABLE "Notification" ADD COLUMN "dedupeKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Notification_dedupeKey_key" ON "Notification"("dedupeKey");

-- DropIndex
DROP INDEX "Notification_userId_idx";

-- CreateIndex
CREATE INDEX "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt");

-- AlterTable
ALTER TABLE "NotificationOutbox" ADD COLUMN "claimedAt" TIMESTAMP(3),
ADD COLUMN "claimToken" TEXT,
ADD COLUMN "nextAttemptAt" TIMESTAMP(3),
ADD COLUMN "deadLetteredAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "NotificationOutbox_deliveredAt_deadLetteredAt_nextAttemptAt_idx" ON "NotificationOutbox"("deliveredAt", "deadLetteredAt", "nextAttemptAt");

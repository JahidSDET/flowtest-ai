-- AlterTable
ALTER TABLE "NotificationChannel" ADD COLUMN "onRecovered" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "remindAfterMinutes" INTEGER;

-- CreateTable
CREATE TABLE "AlertState" (
    "channelId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "failing" BOOLEAN NOT NULL DEFAULT false,
    "failStreak" INTEGER NOT NULL DEFAULT 0,
    "failingSince" TIMESTAMP(3),
    "lastNotifiedAt" TIMESTAMP(3),

    CONSTRAINT "AlertState_pkey" PRIMARY KEY ("channelId","key")
);

-- AddForeignKey
ALTER TABLE "AlertState" ADD CONSTRAINT "AlertState_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "NotificationChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

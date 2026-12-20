-- AlterTable
ALTER TABLE "NotificationChannel" ADD COLUMN "scopeSuiteIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "scopeTestIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

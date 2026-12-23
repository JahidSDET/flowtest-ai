-- AlterTable
ALTER TABLE "InstallSettings" ADD COLUMN     "workerBrowsers" TEXT[] DEFAULT ARRAY[]::TEXT[];

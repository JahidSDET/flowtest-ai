-- AlterTable
ALTER TABLE "Project" ADD COLUMN "recordPassedVideo" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "RunResult" ADD COLUMN "videoId" TEXT;

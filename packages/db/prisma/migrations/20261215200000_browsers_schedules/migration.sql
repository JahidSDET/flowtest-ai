-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "defaultBrowser" TEXT NOT NULL DEFAULT 'chromium',
ADD COLUMN     "defaultViewport" TEXT NOT NULL DEFAULT 'desktop';

-- AlterTable
ALTER TABLE "Run" ADD COLUMN     "scheduleId" TEXT,
ADD COLUMN     "viewport" TEXT NOT NULL DEFAULT 'desktop';

-- AlterTable
ALTER TABLE "SuiteRun" ADD COLUMN     "viewport" TEXT NOT NULL DEFAULT 'desktop';

-- CreateTable
CREATE TABLE "Schedule" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "testCaseId" TEXT,
    "suiteId" TEXT,
    "environmentId" TEXT,
    "browser" TEXT NOT NULL DEFAULT 'chromium',
    "viewport" TEXT NOT NULL DEFAULT 'desktop',
    "cron" TEXT NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "lastRunAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Schedule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Schedule_projectId_idx" ON "Schedule"("projectId");

-- AddForeignKey
ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_testCaseId_fkey" FOREIGN KEY ("testCaseId") REFERENCES "TestCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_suiteId_fkey" FOREIGN KEY ("suiteId") REFERENCES "TestSuite"("id") ON DELETE CASCADE ON UPDATE CASCADE;


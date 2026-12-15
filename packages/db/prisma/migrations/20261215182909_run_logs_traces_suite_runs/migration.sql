-- AlterTable
ALTER TABLE "Run" ADD COLUMN     "suiteRunId" TEXT;

-- AlterTable
ALTER TABLE "RunResult" ADD COLUMN     "logs" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "traceId" TEXT;

-- CreateTable
CREATE TABLE "SuiteRun" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "suiteId" TEXT,
    "name" TEXT NOT NULL,
    "environmentId" TEXT,
    "browser" TEXT NOT NULL DEFAULT 'chromium',
    "startedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SuiteRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SuiteRun_projectId_createdAt_idx" ON "SuiteRun"("projectId", "createdAt");

-- AddForeignKey
ALTER TABLE "Run" ADD CONSTRAINT "Run_suiteRunId_fkey" FOREIGN KEY ("suiteRunId") REFERENCES "SuiteRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuiteRun" ADD CONSTRAINT "SuiteRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuiteRun" ADD CONSTRAINT "SuiteRun_suiteId_fkey" FOREIGN KEY ("suiteId") REFERENCES "TestSuite"("id") ON DELETE SET NULL ON UPDATE CASCADE;

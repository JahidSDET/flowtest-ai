-- DropIndex
DROP INDEX "RunResult_runId_rowIndex_key";

-- AlterTable
ALTER TABLE "Run" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "idempotencyKey" TEXT,
ADD COLUMN     "retries" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "stepTimeoutMs" INTEGER;

-- AlterTable
ALTER TABLE "RunResult" ADD COLUMN     "attempt" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "StepResult" ADD COLUMN     "atMs" INTEGER,
ADD COLUMN     "locator" TEXT,
ADD COLUMN     "pageUrl" TEXT;

-- CreateIndex
CREATE INDEX "Run_suiteRunId_idx" ON "Run"("suiteRunId");

-- CreateIndex
CREATE UNIQUE INDEX "Run_projectId_idempotencyKey_key" ON "Run"("projectId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "RunResult_runId_rowIndex_attempt_key" ON "RunResult"("runId", "rowIndex", "attempt");


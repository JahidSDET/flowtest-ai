-- AlterTable
ALTER TABLE "TestCase" ADD COLUMN     "sourceHash" TEXT,
ADD COLUMN     "sourceKey" TEXT;

-- CreateIndex
CREATE INDEX "TestCase_suiteId_sourceKey_idx" ON "TestCase"("suiteId", "sourceKey");

CREATE TABLE "AttentionDismissal" (
    "testCaseId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "dismissedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttentionDismissal_pkey" PRIMARY KEY ("testCaseId")
);

CREATE INDEX "AttentionDismissal_organizationId_idx" ON "AttentionDismissal"("organizationId");

ALTER TABLE "AttentionDismissal" ADD CONSTRAINT "AttentionDismissal_testCaseId_fkey" FOREIGN KEY ("testCaseId") REFERENCES "TestCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

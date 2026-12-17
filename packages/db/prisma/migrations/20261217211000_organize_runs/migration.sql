-- CreateTable
CREATE TABLE "OrganizeRun" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "items" JSONB NOT NULL DEFAULT '[]',
    "createdPageIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdElementIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "undoneAt" TIMESTAMP(3),
    "undoneById" TEXT,

    CONSTRAINT "OrganizeRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OrganizeRun_projectId_createdAt_idx" ON "OrganizeRun"("projectId", "createdAt");

-- AddForeignKey
ALTER TABLE "OrganizeRun" ADD CONSTRAINT "OrganizeRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- CreateTable
CREATE TABLE "StepGroup" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "archivedAt" TIMESTAMP(3),
    "currentVersion" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StepGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StepGroupVersion" (
    "id" TEXT NOT NULL,
    "stepGroupId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "schemaVersion" INTEGER NOT NULL,
    "definition" JSONB NOT NULL,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StepGroupVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DataTable" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "columns" JSONB NOT NULL,
    "rows" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DataTable_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StepGroup_projectId_archivedAt_idx" ON "StepGroup"("projectId", "archivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "StepGroup_projectId_name_key" ON "StepGroup"("projectId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "StepGroupVersion_stepGroupId_version_key" ON "StepGroupVersion"("stepGroupId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "DataTable_projectId_name_key" ON "DataTable"("projectId", "name");

-- AddForeignKey
ALTER TABLE "StepGroup" ADD CONSTRAINT "StepGroup_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StepGroupVersion" ADD CONSTRAINT "StepGroupVersion_stepGroupId_fkey" FOREIGN KEY ("stepGroupId") REFERENCES "StepGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DataTable" ADD CONSTRAINT "DataTable_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

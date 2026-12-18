-- Custom steps and checks (Runs > Create steps and checks).
CREATE TABLE "CustomItem" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "archivedAt" TIMESTAMP(3),
    "currentVersion" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomItem_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CustomItemVersion" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "inputs" JSONB NOT NULL,
    "code" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "testedHash" TEXT,
    "testedAt" TIMESTAMP(3),
    "error" TEXT,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomItemVersion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CustomItem_projectId_kind_name_key" ON "CustomItem"("projectId", "kind", "name");
CREATE INDEX "CustomItem_projectId_archivedAt_idx" ON "CustomItem"("projectId", "archivedAt");
CREATE UNIQUE INDEX "CustomItemVersion_itemId_version_key" ON "CustomItemVersion"("itemId", "version");

ALTER TABLE "CustomItem" ADD CONSTRAINT "CustomItem_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CustomItemVersion" ADD CONSTRAINT "CustomItemVersion_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "CustomItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

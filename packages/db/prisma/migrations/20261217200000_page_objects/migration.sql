-- Additive only: three new tables, nothing existing is touched.
CREATE TABLE "Page" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'PAGE',
    "urlPatterns" JSONB NOT NULL DEFAULT '[]',
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Page_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PageElement" (
    "id" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "archivedAt" TIMESTAMP(3),
    "currentVersion" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PageElement_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ElementVersion" (
    "id" TEXT NOT NULL,
    "elementId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "schemaVersion" INTEGER NOT NULL,
    "target" JSONB NOT NULL,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ElementVersion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Page_projectId_name_key" ON "Page"("projectId", "name");
CREATE INDEX "Page_projectId_archivedAt_idx" ON "Page"("projectId", "archivedAt");
CREATE UNIQUE INDEX "PageElement_pageId_name_key" ON "PageElement"("pageId", "name");
CREATE INDEX "PageElement_pageId_archivedAt_idx" ON "PageElement"("pageId", "archivedAt");
CREATE UNIQUE INDEX "ElementVersion_elementId_version_key" ON "ElementVersion"("elementId", "version");

ALTER TABLE "Page" ADD CONSTRAINT "Page_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PageElement" ADD CONSTRAINT "PageElement_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "Page"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ElementVersion" ADD CONSTRAINT "ElementVersion_elementId_fkey" FOREIGN KEY ("elementId") REFERENCES "PageElement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

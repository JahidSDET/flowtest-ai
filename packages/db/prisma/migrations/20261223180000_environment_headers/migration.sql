-- CreateTable
CREATE TABLE "EnvironmentHeader" (
    "id" TEXT NOT NULL,
    "environmentId" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "name" TEXT NOT NULL,
    "action" TEXT NOT NULL DEFAULT 'set',
    "value" TEXT NOT NULL DEFAULT '',
    "isSecret" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "appliesTo" TEXT NOT NULL DEFAULT 'site',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EnvironmentHeader_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EnvironmentHeader_environmentId_position_idx" ON "EnvironmentHeader"("environmentId", "position");

-- AddForeignKey
ALTER TABLE "EnvironmentHeader" ADD CONSTRAINT "EnvironmentHeader_environmentId_fkey" FOREIGN KEY ("environmentId") REFERENCES "Environment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "TestCase" ADD COLUMN "startSignedIn" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Project" ADD COLUMN "signInTestId" TEXT;

-- CreateTable
CREATE TABLE "SavedLogin" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "savedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SavedLogin_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SavedLogin_key_key" ON "SavedLogin"("key");

-- CreateIndex
CREATE INDEX "SavedLogin_projectId_idx" ON "SavedLogin"("projectId");

-- AddForeignKey
ALTER TABLE "SavedLogin" ADD CONSTRAINT "SavedLogin_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

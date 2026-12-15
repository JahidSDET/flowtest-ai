-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "selfHealing" TEXT NOT NULL DEFAULT 'heal';

-- AlterTable
ALTER TABLE "StepResult" ADD COLUMN     "healed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "heals" JSONB NOT NULL DEFAULT '[]';

-- CreateIndex
CREATE INDEX "StepResult_healed_idx" ON "StepResult"("healed");

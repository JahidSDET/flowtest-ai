-- AlterTable
ALTER TABLE "Run" ADD COLUMN "generatedValues" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "SuiteRun" ADD COLUMN "generatedValues" JSONB NOT NULL DEFAULT '{}';

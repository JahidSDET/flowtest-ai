-- Tests made through the Claude connector are marked so a person can review them.
ALTER TABLE "TestCase" ADD COLUMN "createdVia" TEXT, ADD COLUMN "reviewedAt" TIMESTAMP(3);

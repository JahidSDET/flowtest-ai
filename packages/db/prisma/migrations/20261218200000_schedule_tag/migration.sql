-- A schedule can run every test that carries a tag.
ALTER TABLE "Schedule" ADD COLUMN "tagId" TEXT;
ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "Tag"("id") ON DELETE CASCADE ON UPDATE CASCADE;

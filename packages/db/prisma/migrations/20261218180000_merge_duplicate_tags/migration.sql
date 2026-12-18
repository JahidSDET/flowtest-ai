-- A tag exists once per project, whatever its capitalization. The Phase 8 ready-made tags added
-- "Smoke" and "Regression" next to existing "smoke" and "regression"; merge each pair into one tag.
-- The tag with the lowest name in plain sort order is kept ("Regression" before "regression").
-- Tests keep their tags: every test on a removed tag is moved to the kept one first.
CREATE TEMP TABLE tag_merge AS
SELECT t."id" AS dup_id, k."id" AS keep_id
FROM "Tag" t
JOIN (
  SELECT DISTINCT ON ("projectId", lower("name")) "id", "projectId", lower("name") AS lname
  FROM "Tag"
  ORDER BY "projectId", lower("name"), "name" COLLATE "C" ASC
) k ON k."projectId" = t."projectId" AND k.lname = lower(t."name")
WHERE t."id" <> k."id";

INSERT INTO "TestCaseTag" ("testCaseId", "tagId")
SELECT DISTINCT c."testCaseId", m.keep_id
FROM "TestCaseTag" c
JOIN tag_merge m ON m.dup_id = c."tagId"
ON CONFLICT DO NOTHING;

DELETE FROM "Tag" WHERE "id" IN (SELECT dup_id FROM tag_merge);
DROP TABLE tag_merge;

-- Phase 8. Suites are flat: lift any suite that sits inside another one to the top level.
-- Tests stay in the suite they were in, so nothing is lost; only the nesting goes. Suite names are
-- already unique per project, so no two suites can clash.
UPDATE "TestSuite" SET "parentId" = NULL WHERE "parentId" IS NOT NULL;

-- Every project gets the Smoke and Regression tags to pick from (no test is tagged by this).
INSERT INTO "Tag" ("id", "projectId", "name", "color")
SELECT gen_random_uuid()::text, p."id", d."name", d."color"
FROM "Project" p
CROSS JOIN (VALUES ('Smoke', '#d97706'), ('Regression', '#2563eb')) AS d("name", "color")
ON CONFLICT ("projectId", "name") DO NOTHING;

-- Every project gets one data table named after it, to hold its values. Extra tables can be added.
INSERT INTO "DataTable" ("id", "projectId", "name", "columns", "rows", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, p."id", left(p."name", 120), '["key"]'::jsonb, '[]'::jsonb, now(), now()
FROM "Project" p
WHERE NOT EXISTS (SELECT 1 FROM "DataTable" t WHERE t."projectId" = p."id" AND t."name" = left(p."name", 120));

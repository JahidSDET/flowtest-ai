-- AlterTable
ALTER TABLE "Run" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'UI';

-- Older runs have no stored type. Work it out from their recorded steps: an API step is one that kept
-- a request/response or reads "Send ..." / "Check that ... response ..."; "Set {{x}}" steps count as
-- neither. Runs of only API steps become API, runs of both become UI_API, everything else stays UI.
-- New runs are classified from the test itself when they are queued.
WITH steps AS (
  SELECT rr."runId" AS run_id,
         (s."api" IS NOT NULL OR s."description" LIKE 'Send %' OR s."description" LIKE 'Check that %response%') AS is_api,
         (s."description" LIKE 'Set {{%') AS is_set
  FROM "StepResult" s
  JOIN "RunResult" rr ON rr."id" = s."runResultId"
), kinds AS (
  SELECT run_id,
         bool_or(is_api) AS has_api,
         bool_or(NOT is_api AND NOT is_set) AS has_ui
  FROM steps
  GROUP BY run_id
)
UPDATE "Run" r
SET "kind" = CASE WHEN k.has_api AND k.has_ui THEN 'UI_API' WHEN k.has_api THEN 'API' ELSE 'UI' END
FROM kinds k
WHERE k.run_id = r."id" AND k.has_api;

-- API tokens get scopes and an optional project limit. Existing tokens keep working as before ("run" only).
ALTER TABLE "ApiToken" ADD COLUMN "scopes" TEXT[] DEFAULT ARRAY['run']::TEXT[],
ADD COLUMN "projectIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

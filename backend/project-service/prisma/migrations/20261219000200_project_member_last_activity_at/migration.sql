ALTER TABLE "project_members"
  ADD COLUMN IF NOT EXISTS "last_activity_at" TIMESTAMPTZ;

UPDATE "project_members"
  SET "last_activity_at" = COALESCE("updated_at", "joined_at")
  WHERE "last_activity_at" IS NULL;

CREATE INDEX IF NOT EXISTS "idx_project_members_user_activity"
  ON "project_members" ("user_id", "status", "last_activity_at" DESC);

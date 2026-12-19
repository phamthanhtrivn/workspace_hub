ALTER TABLE "projects"
  ADD COLUMN IF NOT EXISTS "due_soon_notified_for_date" TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS "idx_projects_start_date"
  ON "projects" ("start_date");

CREATE INDEX IF NOT EXISTS "idx_projects_due_date"
  ON "projects" ("due_date");

CREATE INDEX IF NOT EXISTS "idx_projects_deadline_reminder"
  ON "projects" ("archived", "status", "due_date");

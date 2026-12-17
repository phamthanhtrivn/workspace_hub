BEGIN;
SELECT pg_advisory_xact_lock(8087001);
ALTER TABLE notebook_ai.work_assistant_sessions ADD COLUMN IF NOT EXISTS task_id uuid;
ALTER TABLE notebook_ai.work_assistant_sessions DROP CONSTRAINT work_assistant_context_valid;
ALTER TABLE notebook_ai.work_assistant_sessions ADD CONSTRAINT work_assistant_context_valid CHECK (
  (context_type IN ('dashboard','projects','calendar') AND project_id IS NULL AND task_id IS NULL)
  OR (context_type='project_detail' AND project_id IS NOT NULL AND task_id IS NULL)
  OR (context_type='task_detail' AND project_id IS NOT NULL AND task_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS work_assistant_task_sessions ON notebook_ai.work_assistant_sessions(owner_id,project_id,task_id,updated_at DESC,id DESC) WHERE task_id IS NOT NULL;
COMMIT;

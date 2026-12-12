-- ==============================================================================
-- HANDOVER: Migration 0012 — Performance Indexes & Referential Integrity FK
-- Milestone 3 (P2-1): Covers LATERAL latest-verification lookups, case-insensitive
-- auth/student email lookups, teacher activity feed, reconciliation alerts,
-- project group membership joins, queue claim/stale-job scans, and sections.teacher_id FK.
-- ==============================================================================

-- 1. Latest verification result per submission (LEFT JOIN LATERAL ORDER BY created_at DESC LIMIT 1)
CREATE INDEX IF NOT EXISTS idx_verification_results_sub_created
  ON public.verification_results (submission_id, created_at DESC);

-- 2. Case-insensitive active user lookup on login / registration / roster sync
CREATE INDEX IF NOT EXISTS idx_users_lower_email
  ON public.users (LOWER(email))
  WHERE deleted_at IS NULL;

-- 3. Case-insensitive student lookup scoped by institution
CREATE INDEX IF NOT EXISTS idx_students_lower_email
  ON public.students (institution_id, LOWER(email))
  WHERE deleted_at IS NULL;

-- 4. Teacher activity feed scoped by institution & actor
CREATE INDEX IF NOT EXISTS idx_activity_logs_inst_actor_ts
  ON public.activity_logs (institution_id, actor_user_id, timestamp DESC);

-- 5. Reconciliation alert lookup & resolution by student & status
CREATE INDEX IF NOT EXISTS idx_reconciliation_alerts_inst_stu_status
  ON public.marks_reconciliation_alerts (institution_id, student_id, status);

-- 6. Active project group member lookups
CREATE INDEX IF NOT EXISTS idx_students_project_group_active
  ON public.students (project_group_id)
  WHERE project_group_id IS NOT NULL AND deleted_at IS NULL;

-- 7. Verification worker queue claim scan (ORDER BY priority DESC, queue_position ASC, created_at ASC)
CREATE INDEX IF NOT EXISTS idx_verification_jobs_claim
  ON public.verification_jobs (priority DESC, queue_position ASC, created_at ASC)
  WHERE status = 'PENDING';

-- 8. Verification stale-job recovery scan (status = 'PROCESSING' AND started_at < threshold)
CREATE INDEX IF NOT EXISTS idx_verification_jobs_stale
  ON public.verification_jobs (started_at)
  WHERE status = 'PROCESSING';

-- 9. Enforce referential integrity on sections.teacher_id -> users.id (pre-checked: 0 orphans)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'sections_teacher_id_fkey'
      AND conrelid = 'public.sections'::regclass
  ) THEN
    ALTER TABLE public.sections
      ADD CONSTRAINT sections_teacher_id_fkey
      FOREIGN KEY (teacher_id) REFERENCES public.users(id) ON DELETE RESTRICT;
  END IF;
END $$;

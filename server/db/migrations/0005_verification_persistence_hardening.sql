-- 0005_verification_persistence_hardening.sql
-- Prevent concurrent duplicate submission versions, multiple is_latest=true rows,
-- duplicate active verification jobs, and duplicate ACTIVE reconciliation alerts.

CREATE UNIQUE INDEX IF NOT EXISTS idx_submissions_active_version_unique
  ON public.assignment_submissions (student_id, assignment_id, submission_version)
  WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_submissions_active_latest_unique
  ON public.assignment_submissions (student_id, assignment_id)
  WHERE deleted_at IS NULL AND is_latest = true;

CREATE UNIQUE INDEX IF NOT EXISTS idx_verification_jobs_active_sub_unique
  ON public.verification_jobs (submission_id)
  WHERE status IN ('PENDING', 'QUEUED', 'PROCESSING');

CREATE UNIQUE INDEX IF NOT EXISTS idx_reconciliation_alerts_active_unique
  ON public.marks_reconciliation_alerts (student_id, assignment_id)
  WHERE status = 'ACTIVE';

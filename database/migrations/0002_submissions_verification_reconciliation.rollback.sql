-- Rollback for 0002_submissions_verification_reconciliation.sql
-- WARNING: Destructive rollback — drops submission, verification, reconciliation, and notification tables.

DROP INDEX IF EXISTS public.idx_notifications_recipient;
DROP TABLE IF EXISTS public.notifications;

DROP INDEX IF EXISTS public.idx_reconciliation_alerts_sec_status;
DROP TABLE IF EXISTS public.marks_reconciliation_alerts;

DROP INDEX IF EXISTS public.idx_verification_results_submission;
DROP TABLE IF EXISTS public.verification_results;

DROP INDEX IF EXISTS public.idx_verification_jobs_batch;
DROP INDEX IF EXISTS public.idx_verification_jobs_status_prio;
DROP TABLE IF EXISTS public.verification_jobs;

DROP INDEX IF EXISTS public.idx_submission_files_sub_id;
DROP TABLE IF EXISTS public.submission_files;

DROP INDEX IF EXISTS public.idx_submissions_section_status;
DROP INDEX IF EXISTS public.idx_submissions_assign_student;
DROP TABLE IF EXISTS public.assignment_submissions;

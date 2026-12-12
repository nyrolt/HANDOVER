-- Rollback for 0012_performance_indexes_and_fk.sql

ALTER TABLE public.sections
  DROP CONSTRAINT IF EXISTS sections_teacher_id_fkey;

DROP INDEX IF EXISTS public.idx_verification_jobs_stale;
DROP INDEX IF EXISTS public.idx_verification_jobs_claim;
DROP INDEX IF EXISTS public.idx_students_project_group_active;
DROP INDEX IF EXISTS public.idx_reconciliation_alerts_inst_stu_status;
DROP INDEX IF EXISTS public.idx_activity_logs_inst_actor_ts;
DROP INDEX IF EXISTS public.idx_students_lower_email;
DROP INDEX IF EXISTS public.idx_users_lower_email;
DROP INDEX IF EXISTS public.idx_verification_results_sub_created;

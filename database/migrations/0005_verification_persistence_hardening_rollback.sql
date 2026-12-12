-- 0005_verification_persistence_hardening_rollback.sql
DROP INDEX IF EXISTS public.idx_reconciliation_alerts_active_unique;
DROP INDEX IF EXISTS public.idx_verification_jobs_active_sub_unique;
DROP INDEX IF EXISTS public.idx_submissions_active_latest_unique;
DROP INDEX IF EXISTS public.idx_submissions_active_version_unique;

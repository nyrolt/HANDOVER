-- Rollback 0010: Drop rate_limit_buckets & security_audit_logs (RLS disable optional)
DROP TABLE IF EXISTS public.security_audit_logs;
DROP TABLE IF EXISTS public.rate_limit_buckets;

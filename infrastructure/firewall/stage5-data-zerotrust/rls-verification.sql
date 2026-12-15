-- Handover Stage 5 — Zero-Trust Database RLS & Privilege Verification (STRICTLY READ-ONLY)
-- Run against PostgreSQL / Supabase SQL Editor to confirm every public tenant table has
-- Row-Level Security enabled (and inspect forced RLS + anon/authenticated grant hygiene).

-- 1. Verify RLS enablement and force-RLS posture across all public tables
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS rls_forced,
  (
    SELECT count(*)
    FROM pg_policies p
    WHERE p.schemaname = 'public'
      AND p.tablename = c.relname
  ) AS policy_count
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind = 'r'
ORDER BY c.relrowsecurity ASC, c.relname ASC;

-- 2. Flag any public table missing RLS (expected: 0 rows)
SELECT tablename AS table_missing_rls
FROM pg_tables
WHERE schemaname = 'public'
  AND rowsecurity = false
ORDER BY tablename ASC;

-- 3. Audit anon / authenticated / PUBLIC table grants on sensitive internal tables
SELECT
  table_name,
  grantee,
  string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privileges
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND grantee IN ('anon', 'authenticated', 'PUBLIC')
  AND table_name IN (
    'user_sessions',
    'token_blacklist',
    'rate_limit_buckets',
    'security_audit_logs'
  )
GROUP BY table_name, grantee
ORDER BY table_name, grantee;

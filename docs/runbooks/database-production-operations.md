# Runbook: Database Production Operations & Migrations (Phase 2)

**Scope:** Safely baselining `public.schema_migrations` (`0001`–`0011`), applying `0012_performance_indexes_and_fk.sql`, validating query plans and integrity, executing non-destructive rollbacks, and verifying backup/restore procedures.  
**Safety Rule:** Never execute DDL against the live production database without explicit pre-execution approval and a verified pre-change backup.

---

## 1. Complete Migration Inventory (`0001`–`0012`)

| #      | Forward Migration File                                                 | Companion Rollback File                                     | Scope Summary                                                                                                                           |
| ------ | ---------------------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `0001` | `database/schemas/schema.sql` _(base schema)_                          | N/A _(initial schema)_                                      | Core institutions, users, sections, students, marks, assignments, submissions, project groups, announcements, activity logs, audit logs |
| `0002` | `database/migrations/0002_auth_sessions.sql`                           | `0002_auth_sessions.rollback.sql`                           | `user_sessions` table, auth columns, session indexes                                                                                    |
| `0003` | `database/migrations/0003_cleanup_sec_a.sql`                           | `0003_cleanup_sec_a.rollback.sql`                           | Dangling legacy `sec-a` cleanup                                                                                                         |
| `0004` | `database/migrations/0004_submissions_verification_reconciliation.sql` | `0004_submissions_verification_reconciliation.rollback.sql` | `submission_files`, `verification_results`, `verification_jobs`, `marks_reconciliation_alerts`, `notifications`                         |
| `0005` | `database/migrations/0005_unique_active_verification_job.sql`          | `0005_unique_active_verification_job.rollback.sql`          | Partial unique index preventing duplicate active verification jobs                                                                      |
| `0006` | `database/migrations/0006_student_marketplace.sql`                     | `0006_student_marketplace.rollback.sql`                     | `marketplace_listings` and `marketplace_inquiries`                                                                                      |
| `0007` | `database/migrations/0007_marketplace_rental_and_images.sql`           | `0007_marketplace_rental_and_images.rollback.sql`           | Rental fields and `image_storage_path` on marketplace listings                                                                          |
| `0008` | `database/migrations/0008_per_submission_grading.sql`                  | `0008_per_submission_grading.rollback.sql`                  | `graded_marks`, `graded_at`, `graded_by` + paired/range constraints                                                                     |
| `0009` | `database/migrations/0009_security_hardening_and_scanner.sql`          | `0009_security_hardening_and_scanner.rollback.sql`          | `token_blacklist`, `rate_limit_buckets`, `scanner_subjects`, `scanner_documents`                                                        |
| `0010` | `database/migrations/0010_enable_rls_all_tables.sql`                   | `0010_enable_rls_all_tables.rollback.sql`                   | Enables RLS across all `24` public tables and revokes `user_sessions` from `anon`/`authenticated`                                       |
| `0011` | `database/migrations/0011_token_blacklist_expires_idx.sql`             | `0011_token_blacklist_expires_idx.rollback.sql`             | Index on `token_blacklist(expires_at)` for fast batch pruning                                                                           |
| `0012` | `database/migrations/0012_performance_indexes_and_fk.sql`              | `0012_performance_indexes_and_fk.rollback.sql`              | 8 composite/functional/partial indexes + `sections_teacher_id_fkey`                                                                     |

### Read-Only Live Database Pre-Audit (Verified December 13, 2026)

- Connected role: `postgres` (`can_create_public = true`, `rolbypassrls = true`).
- Tables in `public`: **`24`**; RLS enabled: **`24 / 24`** (`100%`).
- Existing public indexes: **`67`** (`0 / 8` migration `0012` indexes present yet).
- `public.schema_migrations`: **absent** (must be baselined before running `npm run db:migrate`).
- Isolated rolled-back dry-run (`backend/tests/integration/migrations-dryrun.test.ts` + `backend/tests/unit/migrations-integrity.test.ts`): **PASS** (`0012` forward + `EXPLAIN ANALYZE` + rollback verified with zero persisted DDL).

---

## 2. Pre-Change Backup Procedure (Mandatory Before Any Production DDL)

1. Trigger an on-demand snapshot in Supabase Dashboard (**Database → Backups**) OR export a logical backup via direct connection (`DIRECT_URL`, port `5432`):
   ```bash
   pg_dump "$DIRECT_URL" --format=custom --no-owner --no-acl --file="handover_pre_m12_$(date -u +%Y%m%dT%H%M%SZ).dump"
   ```
2. Record the dump size and SHA-256 checksum, and confirm the dump can be listed cleanly with `pg_restore --list`.
3. **Note on Local Host Tooling:** `pg_dump` and `psql` are not installed on this development workstation; execute backup/restore commands from the bastion/CI operations runner where PostgreSQL 15+ client tools are installed.

---

## 3. Production Execution Runbook (Execute Only After Explicit Owner Approval)

### Step 1 — Baseline `public.schema_migrations` (`0001`–`0011`) With Precondition Guards

Run inside a single transaction on `DIRECT_URL`:

```sql
BEGIN;

-- Precondition check: abort if core 0001–0011 objects are missing
DO $$
DECLARE
  missing_tables text[];
BEGIN
  SELECT array_agg(t) INTO missing_tables
  FROM unnest(ARRAY[
    'institutions','users','sections','students','marks','assignments',
    'assignment_submissions','submission_files','verification_results',
    'verification_jobs','marks_reconciliation_alerts','notifications',
    'user_sessions','marketplace_listings','marketplace_inquiries',
    'token_blacklist','rate_limit_buckets','scanner_subjects','scanner_documents'
  ]) AS t
  WHERE to_regclass('public.' || t) IS NULL;

  IF missing_tables IS NOT NULL THEN
    RAISE EXCEPTION 'Baseline aborted: missing expected tables: %', missing_tables;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.schema_migrations (filename)
VALUES
  ('0002_auth_sessions.sql'),
  ('0003_cleanup_sec_a.sql'),
  ('0004_submissions_verification_reconciliation.sql'),
  ('0005_unique_active_verification_job.sql'),
  ('0006_student_marketplace.sql'),
  ('0007_marketplace_rental_and_images.sql'),
  ('0008_per_submission_grading.sql'),
  ('0009_security_hardening_and_scanner.sql'),
  ('0010_enable_rls_all_tables.sql'),
  ('0011_token_blacklist_expires_idx.sql')
ON CONFLICT (filename) DO NOTHING;

COMMIT;
```

### Step 2 — Apply Migration `0012`

```bash
# Point DIRECT_URL to the approved target database and execute the standard migration runner
npm run db:migrate
```

### Step 3 — Verify Migration Tracking

```sql
SELECT filename, applied_at
FROM public.schema_migrations
ORDER BY filename ASC;
```

Confirm exactly `11` rows (`0002` through `0012`) are recorded, and re-running `npm run db:migrate` is a zero-op (`0` new migrations applied).

### Step 4 — Validate Index Creation & Query Plans

```sql
SELECT indexname, tablename
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname IN (
    'idx_verification_results_sub_created',
    'idx_users_lower_email',
    'idx_students_lower_email',
    'idx_activity_logs_inst_actor_ts',
    'idx_marks_reconcil_inst_student_status',
    'idx_students_project_group_active',
    'idx_verification_jobs_claim',
    'idx_verification_jobs_processing_started'
  )
ORDER BY indexname;

-- Verify FK constraint
SELECT conname, convalidated
FROM pg_constraint
WHERE conname = 'sections_teacher_id_fkey';

-- Spot-check EXPLAIN ANALYZE on hot lookup
EXPLAIN ANALYZE
SELECT id, email FROM public.users WHERE LOWER(email) = 'check@college.edu' AND deleted_at IS NULL;
```

### Step 5 — Post-Migration Integrity Checks

```sql
-- Confirm 100% RLS coverage remains intact
SELECT COUNT(*) AS total_tables, COUNT(*) FILTER (WHERE rowsecurity) AS rls_enabled
FROM pg_tables
WHERE schemaname = 'public';

-- Confirm zero orphaned teacher references
SELECT COUNT(*) AS orphan_sections
FROM public.sections s
LEFT JOIN public.users u ON u.id = s.teacher_id
WHERE s.teacher_id IS NOT NULL AND u.id IS NULL;
```

### Step 6 — Safe Rollback Procedure (Non-Destructive)

To roll back **only** `0012` without affecting `0002`–`0011` or any future migrations:

```sql
BEGIN;
-- Execute database/migrations/0012_performance_indexes_and_fk.rollback.sql
-- Then remove ONLY the 0012 tracking row:
DELETE FROM public.schema_migrations
WHERE filename = '0012_performance_indexes_and_fk.sql';
COMMIT;
```

To undo the baseline table **only if no `0012+` migrations exist**:

```sql
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.schema_migrations
    WHERE filename NOT IN (
      '0002_auth_sessions.sql','0003_cleanup_sec_a.sql',
      '0004_submissions_verification_reconciliation.sql','0005_unique_active_verification_job.sql',
      '0006_student_marketplace.sql','0007_marketplace_rental_and_images.sql',
      '0008_per_submission_grading.sql','0009_security_hardening_and_scanner.sql',
      '0010_enable_rls_all_tables.sql','0011_token_blacklist_expires_idx.sql'
    )
  ) THEN
    RAISE EXCEPTION 'Refusing to drop baseline: subsequent migrations exist in schema_migrations';
  END IF;
END $$;
```

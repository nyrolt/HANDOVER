# Runbook: Database Production Operations & Migrations (Phase 2 — Pre-Approval Package)

**Scope:** Verbatim migration equivalence (`0001`–`0012`), precondition-checked `public.schema_migrations` baseline SQL matching `database/scripts/migrate.ts`, migration `0012` review, rollback validation, expected operational impact, and verified local PostgreSQL 18.6 backup/restore drill evidence.

**Safety Rule:** Production database modifications remain **ON HOLD**. Never execute DDL against the live production database without explicit approval immediately before execution and a verified pre-change backup.

---

## 1. Exact Verbatim Migration Inventory (`0001`–`0012`)

Every filename below matches `database/scripts/migrate.ts` and `database/migrations/` character-for-character:

| #      | Tracked Key / Forward File                                            | Companion Rollback File                                     | Scope Summary                                                                                                                           |
| ------ | --------------------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `0001` | `0001_base_schema.sql` _(applied from `database/schemas/schema.sql`)_ | N/A _(initial schema)_                                      | Core institutions, users, sections, students, marks, assignments, submissions, project groups, announcements, activity logs, audit logs |
| `0002` | `0002_submissions_verification_reconciliation.sql`                    | `0002_submissions_verification_reconciliation.rollback.sql` | `submission_files`, `verification_results`, `verification_jobs`, `marks_reconciliation_alerts`, `notifications`                         |
| `0003` | `0003_supabase_auth_sessions.sql`                                     | `0003_supabase_auth_sessions.rollback.sql`                  | `user_sessions`, Supabase Auth linkage, session indexes                                                                                 |
| `0004` | `0004_academic_postgres_hardening.sql`                                | `0004_academic_postgres_hardening.rollback.sql`             | Academic constraints, soft-delete columns, legacy cleanup                                                                               |
| `0005` | `0005_verification_persistence_hardening.sql`                         | `0005_verification_persistence_hardening_rollback.sql`      | Active verification job uniqueness & persistence hardening                                                                              |
| `0006` | `0006_student_marketplace.sql`                                        | `0006_student_marketplace.rollback.sql`                     | `marketplace_listings` and `marketplace_inquiries`                                                                                      |
| `0007` | `0007_indexes.sql`                                                    | `0007_indexes.rollback.sql`                                 | Core query indexes across academic & submission tables                                                                                  |
| `0008` | `0008_submission_grading.sql`                                         | `0008_submission_grading.rollback.sql`                      | `graded_marks`, `graded_at`, `graded_by` + paired/range checks                                                                          |
| `0009` | `0009_marketplace_rent.sql`                                           | `0009_marketplace_rent.rollback.sql`                        | Rental fields and `image_storage_path` on marketplace listings                                                                          |
| `0010` | `0010_security_hardening_rls_ratelimit_audit.sql`                     | `0010_security_hardening_rls_ratelimit_audit.rollback.sql`  | Enables RLS across public tables, revokes `user_sessions` from `anon`/`authenticated`, creates `token_blacklist` & `rate_limit_buckets` |
| `0011` | `0011_security_and_subject_scanner.sql`                               | `0011_security_and_subject_scanner.rollback.sql`            | `scanner_subjects`, `scanner_documents`, and `token_blacklist(expires_at)` index                                                        |
| `0012` | `0012_performance_indexes_and_fk.sql`                                 | `0012_performance_indexes_and_fk.rollback.sql`              | 8 composite/functional/partial indexes + guarded `sections_teacher_id_fkey`                                                             |

### Read-Only Live Schema Equivalence Audit (Verified December 13, 2026)

- Connected role: `postgres` (`can_create_public = true`, `rolbypassrls = true`).
- Live `public` tables: **`24`**; RLS enabled: **`24 / 24`** (`100%`).
- Existing public indexes: **`67`** (`0 / 8` migration `0012` indexes present).
- `public.schema_migrations`: **Absent** (live database untouched).
- `sections.teacher_id` referential integrity precheck: **`0` orphaned rows** (safe to add `sections_teacher_id_fkey`).
- Isolated rolled-back `EXPLAIN ANALYZE` (`migrations-dryrun.test.ts`) + isolated local PostgreSQL 18.6 forward/rollback/re-apply drill: **VERIFIED**.

---

## 2. Expected Operational Impact of Baseline + Migration `0012`

- **Baseline SQL (`0001`–`0011`):** Creates `public.schema_migrations` and inserts `11` metadata rows (`0001_base_schema.sql` through `0011_security_and_subject_scanner.sql`). **Zero table locks, zero data mutations, `< 50 ms` runtime.**
- **Migration `0012` (`0012_performance_indexes_and_fk.sql`):**
  - Creates 8 indexes (`CREATE INDEX IF NOT EXISTS ...`) on current low-volume tables (`< 100 ms` brief `SHARE` locks; safe during a brief low-traffic maintenance window; for very large future tables, `CONCURRENTLY` outside a transaction is recommended).
  - Validates and attaches `sections_teacher_id_fkey` (`ON DELETE SET NULL`) after `0`-orphan precheck.
  - **Downtime required:** None expected on current table sizes (execute during a planned 5-minute maintenance window after capturing a pre-change backup).

---

## 3. Verified Backup & Restore Drill Evidence (Isolated Local PostgreSQL 18.6)

> **Scope Note:** Executed on a completely isolated ephemeral local PostgreSQL 18.6 cluster (`127.0.0.1:15439`, zero contact with production). A matching backup/restore drill against the cloud Supabase snapshot/PITR service remains **`Pending owner action`** prior to production DDL.

- **Tooling:** `pg_dump (PostgreSQL) 18.6` / `pg_restore` (`--format=custom --no-owner --no-acl`)
- **Migration `0012` Rollback & Re-Apply Validation:** Dropped `0012` indexes cleanly (`0` remaining) and re-applied `0012` cleanly with `0` errors.
- **Measured `pg_dump` Duration:** **`455.6 ms`** (`86,897` bytes, SHA-256 `e76d7239913695182f02d04822b045134d207ae0871401fb7458a73e00faef1a`).
- **Measured `pg_restore` Duration (`--exit-on-error`):** **`698.1 ms`** into fresh `handover_recovery_drill`.
- **Post-Restore Verification:** `25/25` public tables (`24` domain + `schema_migrations`), `25/25` RLS enabled, `12/12` tracked migrations, `sections_teacher_id_fkey` present, generated mark total `72.00` intact, cross-tenant query returned `0` rows.

---

## 4. Production Execution Runbook (Execute Only After Separate Explicit Approval)

### Step 0 — Mandatory Pre-Change Backup

```bash
pg_dump "$DIRECT_URL" --format=custom --no-owner --no-acl --file="handover_pre_m12_$(date -u +%Y%m%dT%H%M%SZ).dump"
pg_restore --list handover_pre_m12_*.dump | head -n 40
```

Also confirm a fresh automated or manual snapshot in **Supabase Dashboard → Database → Backups**.

### Step 1 — Baseline `public.schema_migrations` (`0001`–`0011`) With Precondition Guards

Run inside a single transaction on `DIRECT_URL`:

```sql
BEGIN;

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
  ('0001_base_schema.sql'),
  ('0002_submissions_verification_reconciliation.sql'),
  ('0003_supabase_auth_sessions.sql'),
  ('0004_academic_postgres_hardening.sql'),
  ('0005_verification_persistence_hardening.sql'),
  ('0006_student_marketplace.sql'),
  ('0007_indexes.sql'),
  ('0008_submission_grading.sql'),
  ('0009_marketplace_rent.sql'),
  ('0010_security_hardening_rls_ratelimit_audit.sql'),
  ('0011_security_and_subject_scanner.sql')
ON CONFLICT (filename) DO NOTHING;

COMMIT;
```

### Step 2 — Apply Migration `0012` via Tracked Runner

```bash
npm run db:migrate
```

Confirm stdout reports skipping `0001`–`0011` and executing **only** `0012_performance_indexes_and_fk.sql`, and that a second `npm run db:migrate` is a zero-op.

### Step 3 — Post-Migration Verification Queries

```sql
SELECT filename, applied_at
FROM public.schema_migrations
ORDER BY filename ASC;

SELECT indexname, tablename
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname IN (
    'idx_verification_results_sub_created',
    'idx_users_lower_email',
    'idx_students_lower_email',
    'idx_activity_logs_inst_actor_ts',
    'idx_reconciliation_alerts_inst_stu_status',
    'idx_students_project_group_active',
    'idx_verification_jobs_claim',
    'idx_verification_jobs_stale'
  )
ORDER BY indexname;

SELECT conname, convalidated
FROM pg_constraint
WHERE conname = 'sections_teacher_id_fkey';

SELECT COUNT(*) AS total_tables, COUNT(*) FILTER (WHERE rowsecurity) AS rls_enabled
FROM pg_tables
WHERE schemaname = 'public';
```

### Step 4 — Non-Destructive Rollback Procedure

To roll back **only** `0012` without affecting `0001`–`0011` or future migrations:

```sql
BEGIN;
-- Run database/migrations/0012_performance_indexes_and_fk.rollback.sql
DELETE FROM public.schema_migrations
WHERE filename = '0012_performance_indexes_and_fk.sql';
COMMIT;
```

To undo the baseline **only if no `0012+` migrations exist**:

```sql
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.schema_migrations
    WHERE filename NOT IN (
      '0001_base_schema.sql',
      '0002_submissions_verification_reconciliation.sql',
      '0003_supabase_auth_sessions.sql',
      '0004_academic_postgres_hardening.sql',
      '0005_verification_persistence_hardening.sql',
      '0006_student_marketplace.sql',
      '0007_indexes.sql',
      '0008_submission_grading.sql',
      '0009_marketplace_rent.sql',
      '0010_security_hardening_rls_ratelimit_audit.sql',
      '0011_security_and_subject_scanner.sql'
    )
  ) THEN
    RAISE EXCEPTION 'Refusing to drop baseline: subsequent migrations exist in schema_migrations';
  END IF;
END $$;
```

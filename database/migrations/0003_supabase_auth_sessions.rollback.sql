-- WARNING: DESTRUCTIVE ONCE NEW DATA EXISTS.
-- Running this rollback drops public.user_sessions (invalidating all active sessions)
-- and permanently drops auth_user_id, email_verified_at, students.user_id,
-- marks.assignment_marks, group_requests.(reviewed_by, feedback, deleted_at),
-- and announcements.deleted_at along with any data written to those columns after 0003 ran.
-- Back up before running.

BEGIN;

-- 1. Drop only indexes added by 0003
DROP INDEX IF EXISTS public.idx_user_sessions_expires_at;
DROP INDEX IF EXISTS public.idx_user_sessions_user_id;
DROP INDEX IF EXISTS public.idx_sections_teacher_id;
DROP INDEX IF EXISTS public.idx_students_section_id;
DROP INDEX IF EXISTS public.idx_students_user_id;
DROP INDEX IF EXISTS public.idx_students_section_user_unique;
DROP INDEX IF EXISTS public.idx_users_institution_role;

-- 2. Drop user_sessions table added by 0003
DROP TABLE IF EXISTS public.user_sessions;

-- 3. Remove only columns/constraints added by 0003 on dependent tables
ALTER TABLE public.announcements
  DROP COLUMN IF EXISTS deleted_at;

ALTER TABLE public.group_requests
  DROP COLUMN IF EXISTS deleted_at,
  DROP COLUMN IF EXISTS feedback,
  DROP COLUMN IF EXISTS reviewed_by;

ALTER TABLE public.marks
  DROP CONSTRAINT IF EXISTS marks_assignment_marks_check,
  DROP COLUMN IF EXISTS assignment_marks;

ALTER TABLE public.students
  DROP COLUMN IF EXISTS user_id;

-- 4. Restore exact pre-0003 users columns, CHECK constraint order, and NULL role default
ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS users_role_check;

ALTER TABLE public.users
  ADD CONSTRAINT users_role_check CHECK (role = ANY (ARRAY['teacher'::text, 'student'::text, 'admin'::text]));

ALTER TABLE public.users
  ALTER COLUMN role DROP DEFAULT,
  DROP COLUMN IF EXISTS email_verified_at,
  DROP COLUMN IF EXISTS auth_user_id;

-- 5. Restore original seed section row if missing
INSERT INTO public.sections (id, institution_id, section_name, course_name, academic_year, teacher_id)
VALUES ('sec-a', 'inst-college-1', 'A (CSE)', 'Computer Science & Engineering', '2026-2027', 'prof-vance')
ON CONFLICT (id) DO NOTHING;

COMMIT;

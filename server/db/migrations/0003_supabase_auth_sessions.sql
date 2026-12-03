BEGIN;

-- 1. Safely remove dangling demo section ('sec-a' / 'prof-vance') only if unreferenced
DELETE FROM public.sections s
WHERE s.id = 'sec-a'
  AND s.teacher_id = 'prof-vance'
  AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = 'prof-vance')
  AND NOT EXISTS (SELECT 1 FROM public.students st WHERE st.section_id = s.id)
  AND NOT EXISTS (SELECT 1 FROM public.marks m WHERE m.section_id = s.id)
  AND NOT EXISTS (SELECT 1 FROM public.assignments a WHERE a.section_id = s.id)
  AND NOT EXISTS (SELECT 1 FROM public.project_groups pg WHERE pg.section_id = s.id)
  AND NOT EXISTS (SELECT 1 FROM public.group_requests gr WHERE gr.section_id = s.id)
  AND NOT EXISTS (SELECT 1 FROM public.announcements an WHERE an.section_id = s.id)
  AND NOT EXISTS (SELECT 1 FROM public.assignment_submissions sub WHERE sub.section_id = s.id)
  AND NOT EXISTS (SELECT 1 FROM public.verification_jobs vj WHERE vj.section_id = s.id)
  AND NOT EXISTS (SELECT 1 FROM public.marks_reconciliation_alerts ma WHERE ma.section_id = s.id);

-- 2. Link public.users to Supabase Auth, enforce role CHECK and 'student' default
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;

ALTER TABLE public.users
  ALTER COLUMN role SET DEFAULT 'student';

ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS users_role_check;

ALTER TABLE public.users
  ADD CONSTRAINT users_role_check CHECK (role IN ('student', 'teacher', 'admin'));

-- 3. Link public.students to verified users while supporting multiple sections per user
ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS user_id TEXT REFERENCES public.users(id) ON DELETE SET NULL;

-- 4. Align dependent tables so core records move cleanly to Postgres without split data
ALTER TABLE public.marks
  ADD COLUMN IF NOT EXISTS assignment_marks NUMERIC(5,2) NOT NULL DEFAULT 0;

ALTER TABLE public.marks
  DROP CONSTRAINT IF EXISTS marks_assignment_marks_check;

ALTER TABLE public.marks
  ADD CONSTRAINT marks_assignment_marks_check CHECK (assignment_marks >= 0 AND assignment_marks <= 20);

ALTER TABLE public.group_requests
  ADD COLUMN IF NOT EXISTS reviewed_by TEXT,
  ADD COLUMN IF NOT EXISTS feedback TEXT,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

ALTER TABLE public.announcements
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

-- 5. Server-side Postgres sessions (replaces in-memory Map & localStorage trust)
CREATE TABLE IF NOT EXISTS public.user_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  auth_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enable RLS and block anon/authenticated Data API access to user_sessions
ALTER TABLE public.user_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.user_sessions FROM anon, authenticated;

-- 6. Non-redundant indexes (skipping unique columns already auto-indexed by Postgres)
CREATE INDEX IF NOT EXISTS idx_users_institution_role ON public.users(institution_id, role);
CREATE UNIQUE INDEX IF NOT EXISTS idx_students_section_user_unique
  ON public.students(section_id, user_id)
  WHERE user_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_students_user_id ON public.students(user_id);
CREATE INDEX IF NOT EXISTS idx_students_section_id ON public.students(section_id);
CREATE INDEX IF NOT EXISTS idx_sections_teacher_id ON public.sections(teacher_id);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON public.user_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at ON public.user_sessions(expires_at);

COMMIT;

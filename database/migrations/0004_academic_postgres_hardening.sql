BEGIN;

-- 1. Soft-delete-safe unique roll number per section
ALTER TABLE public.students
  DROP CONSTRAINT IF EXISTS students_section_id_roll_number_key;

CREATE UNIQUE INDEX IF NOT EXISTS idx_students_section_roll_unique_active
  ON public.students(section_id, roll_number)
  WHERE deleted_at IS NULL;

-- 2. Enforce section integrity on announcements
ALTER TABLE public.announcements
  DROP CONSTRAINT IF EXISTS announcements_section_id_fkey;

ALTER TABLE public.announcements
  ADD CONSTRAINT announcements_section_id_fkey
  FOREIGN KEY (section_id) REFERENCES public.sections(id) ON DELETE CASCADE;

-- 3. Add audit actor reference on activity_logs
ALTER TABLE public.activity_logs
  ADD COLUMN IF NOT EXISTS actor_user_id TEXT REFERENCES public.users(id) ON DELETE SET NULL;

-- 4. Multi-tenant & ownership query indexes
CREATE INDEX IF NOT EXISTS idx_sections_inst_teacher_active
  ON public.sections(institution_id, teacher_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_assignments_inst_section_active
  ON public.assignments(institution_id, section_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_marks_inst_section_active
  ON public.marks(institution_id, section_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_project_groups_inst_section_active
  ON public.project_groups(institution_id, section_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_group_requests_inst_sec_status_active
  ON public.group_requests(institution_id, section_id, status)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_group_requests_student_id
  ON public.group_requests(student_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_announcements_inst_section_active
  ON public.announcements(institution_id, section_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_activity_logs_inst_timestamp
  ON public.activity_logs(institution_id, timestamp DESC);

COMMIT;

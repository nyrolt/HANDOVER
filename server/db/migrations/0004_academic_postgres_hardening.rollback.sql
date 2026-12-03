-- Note: Restoring the unconditional UNIQUE(section_id, roll_number) constraint will fail
-- if duplicate (section_id, roll_number) rows exist across soft-deleted and active rows.

BEGIN;

DROP INDEX IF EXISTS public.idx_activity_logs_inst_timestamp;
DROP INDEX IF EXISTS public.idx_announcements_inst_section_active;
DROP INDEX IF EXISTS public.idx_group_requests_student_id;
DROP INDEX IF EXISTS public.idx_group_requests_inst_sec_status_active;
DROP INDEX IF EXISTS public.idx_project_groups_inst_section_active;
DROP INDEX IF EXISTS public.idx_marks_inst_section_active;
DROP INDEX IF EXISTS public.idx_assignments_inst_section_active;
DROP INDEX IF EXISTS public.idx_sections_inst_teacher_active;

ALTER TABLE public.activity_logs
  DROP COLUMN IF EXISTS actor_user_id;

ALTER TABLE public.announcements
  DROP CONSTRAINT IF EXISTS announcements_section_id_fkey;

DROP INDEX IF EXISTS public.idx_students_section_roll_unique_active;

ALTER TABLE public.students
  ADD CONSTRAINT students_section_id_roll_number_key UNIQUE (section_id, roll_number);

COMMIT;

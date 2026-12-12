-- Rollback for 0008_submission_grading.sql

ALTER TABLE public.assignment_submissions
  DROP CONSTRAINT IF EXISTS chk_assignment_submissions_graded_pair;

ALTER TABLE public.assignment_submissions
  DROP COLUMN IF EXISTS graded_by,
  DROP COLUMN IF EXISTS graded_at,
  DROP COLUMN IF EXISTS graded_marks;

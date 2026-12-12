-- Per-submission grading columns with range and paired-timestamp constraints
ALTER TABLE public.assignment_submissions
  ADD COLUMN IF NOT EXISTS graded_marks NUMERIC(5,2) CHECK (graded_marks IS NULL OR (graded_marks >= 0 AND graded_marks <= 20)),
  ADD COLUMN IF NOT EXISTS graded_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS graded_by TEXT REFERENCES public.users(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_assignment_submissions_graded_pair'
  ) THEN
    ALTER TABLE public.assignment_submissions
      ADD CONSTRAINT chk_assignment_submissions_graded_pair
      CHECK ((graded_marks IS NULL AND graded_at IS NULL) OR (graded_marks IS NOT NULL AND graded_at IS NOT NULL));
  END IF;
END $$;

-- Performance indexes for scoped submission & notification queries
CREATE INDEX IF NOT EXISTS idx_assignment_submissions_section_created
  ON public.assignment_submissions (section_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_recipient_created
  ON public.notifications (institution_id, recipient_user_id, created_at DESC);

-- Rollback for 0007_indexes.sql

DROP INDEX IF EXISTS public.idx_notifications_recipient_created;
DROP INDEX IF EXISTS public.idx_assignment_submissions_section_created;

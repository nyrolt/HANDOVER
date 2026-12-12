-- Rollback for 0011_security_and_subject_scanner.sql
-- WARNING: Destructive rollback — drops scanner documents/subjects and token_blacklist tables.

DROP INDEX IF EXISTS public.idx_scanner_documents_subject_created;
DROP TABLE IF EXISTS public.scanner_documents;

DROP INDEX IF EXISTS public.idx_scanner_subjects_owner;
DROP TABLE IF EXISTS public.scanner_subjects;

DROP INDEX IF EXISTS public.idx_token_blacklist_expires;
DROP TABLE IF EXISTS public.token_blacklist;

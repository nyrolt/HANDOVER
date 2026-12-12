-- 0011: Token Blacklist & Subject-Isolated AI Document Scanner (with Postgres RLS)

CREATE TABLE IF NOT EXISTS public.token_blacklist (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT,
  reason TEXT NOT NULL DEFAULT 'logout',
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_token_blacklist_expires
  ON public.token_blacklist (expires_at);

CREATE TABLE IF NOT EXISTS public.scanner_subjects (
  id TEXT PRIMARY KEY,
  institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_scanner_subjects_owner
  ON public.scanner_subjects (institution_id, owner_user_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.scanner_documents (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL REFERENCES public.scanner_subjects(id) ON DELETE CASCADE,
  institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  original_filename TEXT NOT NULL,
  detected_mime TEXT NOT NULL,
  file_size INTEGER NOT NULL CHECK (file_size >= 0),
  checksum_sha256 TEXT NOT NULL,
  encrypted_extracted_text TEXT NOT NULL,
  summary TEXT NOT NULL,
  key_points JSONB NOT NULL DEFAULT '[]'::jsonb,
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  forensics_verdict TEXT NOT NULL DEFAULT 'CLEAN',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_scanner_documents_subject_created
  ON public.scanner_documents (subject_id, created_at DESC)
  WHERE deleted_at IS NULL;

ALTER TABLE public.token_blacklist ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scanner_subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scanner_documents ENABLE ROW LEVEL SECURITY;

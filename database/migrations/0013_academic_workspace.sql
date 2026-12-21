-- Academic Workspace: Study Notes Vault, Projects & Lab Repository, and Team Finder
-- Multi-tenant scoped by institution_id, soft deletes via deleted_at, RLS enabled.

-- 1. Study Notes Vault resources
CREATE TABLE IF NOT EXISTS public.workspace_resources (
  id TEXT PRIMARY KEY,
  institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  section_id TEXT REFERENCES public.sections(id) ON DELETE SET NULL,
  project_group_id TEXT REFERENCES public.project_groups(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL,
  semester TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL CHECK (
    category IN (
      'Lecture Notes',
      'Study Guides',
      'Question Banks',
      'Practical Materials',
      'Reference Documents',
      'Other'
    )
  ),
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  visibility TEXT NOT NULL DEFAULT 'institution' CHECK (
    visibility IN ('private', 'group', 'section', 'course', 'institution')
  ),
  resource_url TEXT,
  attachment_filename TEXT,
  attachment_storage_path TEXT,
  attachment_mime_type TEXT,
  attachment_size INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_workspace_resources_inst_created
  ON public.workspace_resources (institution_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_workspace_resources_owner
  ON public.workspace_resources (owner_user_id)
  WHERE deleted_at IS NULL;

-- 2. Academic Projects Showcase
CREATE TABLE IF NOT EXISTS public.workspace_projects (
  id TEXT PRIMARY KEY,
  institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  section_id TEXT REFERENCES public.sections(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  short_description TEXT NOT NULL,
  detailed_description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Software',
  subject TEXT NOT NULL,
  semester TEXT NOT NULL DEFAULT '',
  technologies JSONB NOT NULL DEFAULT '[]'::jsonb,
  skills JSONB NOT NULL DEFAULT '[]'::jsonb,
  github_url TEXT,
  live_url TEXT,
  cover_storage_path TEXT,
  cover_mime_type TEXT,
  attachment_filename TEXT,
  attachment_storage_path TEXT,
  attachment_mime_type TEXT,
  attachment_size INTEGER,
  visibility TEXT NOT NULL DEFAULT 'institution' CHECK (
    visibility IN ('private', 'section', 'course', 'institution')
  ),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_workspace_projects_inst_created
  ON public.workspace_projects (institution_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.workspace_project_contributors (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES public.workspace_projects(id) ON DELETE CASCADE,
  institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'Contributor',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_workspace_project_contributors_project
  ON public.workspace_project_contributors (project_id);

-- 3. Lab Repository Documents
CREATE TABLE IF NOT EXISTS public.workspace_lab_documents (
  id TEXT PRIMARY KEY,
  institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  owner_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  section_id TEXT REFERENCES public.sections(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL,
  semester TEXT NOT NULL DEFAULT '',
  experiment_number TEXT,
  category TEXT NOT NULL CHECK (
    category IN (
      'Lab Manual',
      'Practical Assignment',
      'Lab Record',
      'Reference PDF',
      'Programming Exercise',
      'Source Code',
      'Experiment Documentation',
      'Course Document'
    )
  ),
  visibility TEXT NOT NULL DEFAULT 'institution' CHECK (
    visibility IN ('private', 'section', 'course', 'institution')
  ),
  original_filename TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  file_mime_type TEXT NOT NULL,
  file_size INTEGER NOT NULL CHECK (file_size > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_workspace_lab_documents_inst_created
  ON public.workspace_lab_documents (institution_id, created_at DESC)
  WHERE deleted_at IS NULL;

-- 4. Team Finder Opportunities, Applications, and Memberships
CREATE TABLE IF NOT EXISTS public.workspace_team_posts (
  id TEXT PRIMARY KEY,
  institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  leader_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  section_id TEXT REFERENCES public.sections(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Academic Project',
  subject TEXT NOT NULL,
  required_skills JSONB NOT NULL DEFAULT '[]'::jsonb,
  technologies JSONB NOT NULL DEFAULT '[]'::jsonb,
  roles_recruiting JSONB NOT NULL DEFAULT '[]'::jsonb,
  max_members INTEGER NOT NULL CHECK (max_members >= 2 AND max_members <= 20),
  current_members INTEGER NOT NULL DEFAULT 1 CHECK (current_members >= 1 AND current_members <= max_members),
  collaboration_preferences TEXT NOT NULL DEFAULT '',
  application_instructions TEXT NOT NULL DEFAULT '',
  deadline DATE,
  visibility TEXT NOT NULL DEFAULT 'institution' CHECK (
    visibility IN ('section', 'course', 'institution')
  ),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_workspace_team_posts_inst_status
  ON public.workspace_team_posts (institution_id, status, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.workspace_team_applications (
  id TEXT PRIMARY KEY,
  team_post_id TEXT NOT NULL REFERENCES public.workspace_team_posts(id) ON DELETE CASCADE,
  institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  applicant_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  introduction TEXT NOT NULL,
  relevant_skills TEXT NOT NULL,
  interest_note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'accepted', 'rejected', 'withdrawn')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (team_post_id, applicant_user_id)
);

CREATE INDEX IF NOT EXISTS idx_workspace_team_applications_post
  ON public.workspace_team_applications (team_post_id, status);

CREATE INDEX IF NOT EXISTS idx_workspace_team_applications_applicant
  ON public.workspace_team_applications (applicant_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.workspace_team_members (
  id TEXT PRIMARY KEY,
  team_post_id TEXT NOT NULL REFERENCES public.workspace_team_posts(id) ON DELETE CASCADE,
  institution_id TEXT NOT NULL REFERENCES public.institutions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'Member',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (team_post_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_workspace_team_members_post
  ON public.workspace_team_members (team_post_id);

-- Enforce Row-Level Security and revoke direct PostgREST anon/authenticated access
ALTER TABLE public.workspace_resources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_project_contributors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_lab_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_team_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_team_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_team_members ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.workspace_resources FROM anon, authenticated;
REVOKE ALL ON public.workspace_projects FROM anon, authenticated;
REVOKE ALL ON public.workspace_project_contributors FROM anon, authenticated;
REVOKE ALL ON public.workspace_lab_documents FROM anon, authenticated;
REVOKE ALL ON public.workspace_team_posts FROM anon, authenticated;
REVOKE ALL ON public.workspace_team_applications FROM anon, authenticated;
REVOKE ALL ON public.workspace_team_members FROM anon, authenticated;

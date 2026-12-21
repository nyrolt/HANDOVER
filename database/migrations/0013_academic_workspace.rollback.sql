-- Rollback for 0013_academic_workspace.sql
DROP TABLE IF EXISTS public.workspace_team_members;
DROP TABLE IF EXISTS public.workspace_team_applications;
DROP TABLE IF EXISTS public.workspace_team_posts;
DROP TABLE IF EXISTS public.workspace_lab_documents;
DROP TABLE IF EXISTS public.workspace_project_contributors;
DROP TABLE IF EXISTS public.workspace_projects;
DROP TABLE IF EXISTS public.workspace_resources;

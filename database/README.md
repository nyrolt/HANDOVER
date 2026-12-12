# Handover Database Management

This directory is the single source of truth for Handover's PostgreSQL / Supabase schema, forward and rollback SQL migrations, and administrative seed scripts.

## Layout

- `schemas/schema.sql` — Base PostgreSQL schema (tracked as `0001_base_schema.sql`).
- `migrations/` — Numbered forward SQL migrations (`0002`–`0011`) and companion rollback SQL scripts (`*.rollback.sql` / `*_rollback.sql`).
- `scripts/migrate.ts` — Idempotent migration runner tracking applied files in `public.schema_migrations`.
- `seeds/seed.ts` — Development/demo institutional seed script (requires seed credentials via environment variables).
- `seeds/createAdmin.ts` — Provisions or promotes an institution admin account in Supabase Auth and `public.users`.

## Common Commands (Run From Repository Root)

```bash
# Apply pending forward migrations (uses DIRECT_URL or DATABASE_URL from root .env)
npm run db:migrate

# Seed development data
npm run db:seed

# Create or update an institution administrator
ADMIN_EMAIL=admin@example.edu ADMIN_PASSWORD=... ADMIN_NAME="Institution Admin" npm run db:create-admin
```

## Rollbacks & Backups

- Rollback scripts (`*.rollback.sql`) are skipped automatically by `migrate.ts` and must be executed intentionally in a transaction after pre-checking live data.
- Never store real database dumps or backups in Git. Follow `docs/runbooks/backups.md` for scheduled Supabase / `pg_dump` backups and restore drills.

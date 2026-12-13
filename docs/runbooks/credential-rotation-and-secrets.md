# Runbook: Security & Credential Closure (Phase 1)

**Scope:** Closing historical credential exposure (`SEC-01`, Git commit `71a3843`), synchronizing deployment secret stores, and verifying zero-secret hygiene before production launch.  
**Rule:** Never print, log, paste, or commit secret values in terminal output, tickets, runbooks, or Git.

---

## 1. Confirmed Exposure Inventory (Read-Only Audit)

Read-only inspection of Git commit `71a3843` (`feat(database): connect Handover to Supabase PostgreSQL with schema migrations and client services`) confirmed:

- Historical PostgreSQL connection credentials appeared in `.env.example`, `server/db/migrate.ts`, and `server/db/supabase.ts` at that commit.
- A public Supabase publishable/anon key appeared in `frontend/src/services/supabase.ts` (no `service_role` or `sb_secret_` key was committed).
- Current HEAD (`main`) tracks **zero** secret files (`git ls-files ".env*" "uploads/"` returns only `.env.example`, which contains strictly placeholder values).
- **Status:** `PENDING OWNER ACTION` / `BLOCKED` until the authorized project/database owner executes the rotation checklist below and signs off.

---

## 2. Mandatory Rotation & Synchronization Checklist

Execute every step in order during a planned maintenance window (or staged dual-window):

### A. Database Password Rotation

- [ ] Log in to the Supabase Dashboard (Production project) → **Project Settings → Database → Reset Database Password**.
- [ ] Generate a new high-entropy random password (≥ 32 characters, URL-safe alphanumeric to avoid URI encoding bugs in PgBouncer/Node drivers).
- [ ] Record the password **only** in the organization's secret manager (never in local chat, email, or Git).

### B. `DATABASE_URL` & `DIRECT_URL` Synchronization

- [ ] Update `DATABASE_URL` in the secret manager to use the new password via the **Supabase Transaction Pooler** (port `6543`, `?sslmode=require`).
- [ ] Update `DIRECT_URL` (used exclusively for `npm run db:migrate` DDL operations) to use the new password via the **Direct / Session Connection** (port `5432`, `?sslmode=require`).
- [ ] Confirm staging uses a completely separate Supabase project and distinct credentials.

### C. Secret-Manager Configuration Audit

Verify every production environment secret is populated in the deployment secret manager (GitHub Environments / Cloud Secret Manager / Hosting Dashboard) and absent from client bundles:

- [ ] `DATABASE_URL` (backend replicas only)
- [ ] `DIRECT_URL` (migration runner only — not exposed to API replicas unless needed)
- [ ] `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (backend replicas only; never exposed with `VITE_` prefix)
- [ ] `VAULT_ENCRYPTION_KEY` (exact 32-byte high-entropy key; backend fails fast in `NODE_ENV=production` if missing or invalid)
- [ ] `TEACHER_SCAN_INTERNAL_TOKEN` (shared exclusively between Express replicas and the private Python Forensics service)
- [ ] `COOKIE_SECURE=true`, `COOKIE_SAME_SITE=lax` (or `none` only if cross-site required), `COOKIE_DOMAIN`, `ALLOWED_ORIGINS`, `TRUST_PROXY_HOPS`

### D. Backend Replica & Supabase Auth Connectivity Verification

- [ ] Perform a rolling restart of all Express API replicas so they pick up the rotated credentials.
- [ ] Verify `/api/live` returns `200 { "status": "alive" }`.
- [ ] Verify `/api/ready` returns `200 { "status": "ready", "checks": { "database": { "ok": true } } }`.
- [ ] Verify Supabase Auth connectivity with an ephemeral staging test account sign-in (`POST /api/auth/login`), session check (`GET /api/auth/me`), and logout (`POST /api/auth/logout`).
- [ ] Verify the old credential from `71a3843` is rejected with `password authentication failed` when tested from an isolated admin shell (never log the password).

### E. Git History Hygiene Policy

- **Do NOT rewrite Git history (`git filter-repo` / BFG) or force-push `main` without a coordinated repository maintenance plan.**
- **Private Repository:** Rotating the password in Supabase completely neutralizes the historical credential in `71a3843`. Document the rotation date and owner sign-off below.
- **If the Repository Will Ever Be Made Public:** Schedule a coordinated freeze window, run `git filter-repo` to purge the affected blobs from commit `71a3843`, force-push all branches/tags, contact GitHub Support to clear cached commit views, and require all collaborators to re-clone fresh.

---

## 3. Rollback & Sign-Off

- **Rollback:** Database password rotation is forward-only; if a replica fails to connect after rotation, verify URL-encoding of special characters and re-sync the new `DATABASE_URL` in the secret manager, then restart replicas.
- **Owner Sign-Off Required:**
  - Rotated By: `__________________`
  - Date (UTC): `__________________`
  - Old Password Verified Rejected: `[ ] Yes`
  - `/api/ready` Verified `200 OK` on All Replicas: `[ ] Yes`

# Stage 5 — Data Layer & Internal Zero-Trust Boundaries

Even if an outer network or application control were bypassed, Stage 5 enforces strict cryptographic, network, and tenant isolation at the data and service-to-service boundaries.

## 1. PostgreSQL Row-Level Security (RLS) & TLS
- **Mandatory TLS:** `backend/src/config/database.ts` validates `DATABASE_URL` via `validateDatabaseConnectionPolicy()` (`backend/src/modules/security/databaseFirewall.ts`) before opening the pool, requiring `ssl: "require"` (`sslmode=require` in production), approved host allowlists, bounded connection pools (`max <= 50`), `statement_timeout`, and `idle_in_transaction_session_timeout`.
- **RLS Coverage:** Every table in `public` must have `ENABLE ROW LEVEL SECURITY` active (`rls-verification.sql`). Sensitive security tables (`user_sessions`, `token_blacklist`, `rate_limit_buckets`, `security_audit_logs`) must not expose `anon`/`authenticated` grants.
- **Multi-Tenant Scoping:** Every service query enforces `institution_id` (and `section_id` / ownership checks via `can()` / `assertCan()` in `shared/src/permissions.ts`).

## 2. Cryptographic Vault at Rest (`VAULT_ENCRYPTION_KEY`)
- Sensitive document scanner extractions are encrypted at rest with **AES-256-GCM** (`backend/src/modules/security/cryptoVault.ts`) using per-record random 96-bit IVs, authentication tags, and `keyVersion` metadata for zero-downtime key rotation.
- `validateVaultKeyConfig()` runs at server boot (`backend/src/server.ts`) and **fails fast** in `NODE_ENV=production` if `VAULT_ENCRYPTION_KEY` is missing or not exactly 32 bytes.

## 3. Object Storage Boundary (`STORAGE_DRIVER=supabase`)
- In production, set `STORAGE_DRIVER=supabase` with a **private** Supabase Storage bucket (`SUPABASE_STORAGE_BUCKET=handover-submissions`).
- Internal storage paths (`storage_path`, `stored_filename`) are stripped from public API responses; downloads are authorized server-side through `GET /api/submissions/files/:id/download` and `GET /api/student/marketplace/:id/image`.
- Outbound storage HTTP calls are gated by `assertAllowedEgressUrl()` to prevent SSRF.

## 4. Private Forensics Microservice Boundary (`TEACHER_SCAN_INTERNAL_TOKEN`)
- The Python Forensics engine (`forensics/app.py`, encrypted source in `forensics/app.py.enc`) binds strictly to loopback (`127.0.0.1:8000`) or an owner-hosted private HTTPS endpoint (`npm run forensics:host`).
- Every `POST /api/inspect` request requires the shared secret header `X-Teacher-Scan-Token` (`TEACHER_SCAN_INTERNAL_TOKEN`).
- In production (`NODE_ENV=production` or `TEACHER_SCAN_ENV=production`), `/`, `/docs`, `/redoc`, and `/openapi.json` return `404`.
- Client deployments running without `forensics.key` connect strictly over `https://` (`TEACHER_SCAN_URL`) with local CLI fallback automatically disabled (`backend/src/integrations/pythonForensics.service.ts`).

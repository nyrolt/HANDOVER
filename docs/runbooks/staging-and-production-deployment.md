# Runbook: Staging & Production Deployment Architecture and Rollback (Phase 4)

**Scope:** Production-like 6-tier deployment topology, strict Staging vs. Production environment separation, zero-downtime deployment steps, and rollback procedures.

---

## 1. Target 6-Tier Architecture

```text
                ┌────────────────────────────────────────────────────┐
                │   TLS 1.3 Edge / Load Balancer (NGINX / Cloud ALB) │
                │   infrastructure/nginx/nginx.conf (:443, HTTP/2)   │
                │   • /healthz (200 ok)                              │
                │   • /api/* -> least_conn handover_api_pool         │
                │   • /*     -> handover_frontend_pool               │
                └──────────────┬─────────────────────────┬───────────┘
                               │                         │
                               ▼                         ▼
        ┌──────────────────────────────────┐  ┌─────────────────────────────────────┐
        │ Frontend SSR (@handover/frontend)│  │ Backend API (@handover/backend)     │
        │ React 19 + TanStack Start SSR    │  │ Express 5 Modular Monolith          │
        │ Nitro server / Edge Workers      │  │ >= 2 stateless replicas (:5001/:5002) │
        │ Per-request 128-bit CSP nonces   │  │ Graceful SIGTERM drain (15s)        │
        └──────────────────────────────────┘  └──────────┬──────────────┬───────────┘
                                                         │              │
                        PgBouncer :6543 (TLS)            │              │ Private VPC/Loopback
                        + Supabase Storage HTTPS         │              │ X-Teacher-Scan-Token
                                                         ▼              ▼
        ┌──────────────────────────────────┐  ┌─────────────────────────────────────┐
        │ Supabase PostgreSQL + Auth +     │  │ Python Forensics Service (:8000)    │
        │ Private Storage Bucket           │  │ FastAPI + PyMuPDF + Lazy RapidOCR   │
        │ • 24/24 tables RLS enabled       │  │ • NODE_ENV/TEACHER_SCAN_ENV=prod    │
        │ • handover-submissions (private) │  │ • /docs, /redoc, /openapi, / = 404  │
        │ • Custom SMTP (SPF/DKIM/DMARC)   │  │ • Never publicly routable           │
        └──────────────────────────────────┘  └─────────────────────────────────────┘
```

---

## 2. Strict Staging vs. Production Separation Matrix

Staging and Production **MUST NOT** share databases, storage buckets, auth tenants, or secrets:

| Dimension                                                                                        | Staging Environment                                                                            | Production Environment                                                                         |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **Frontend Domain (`VITE_APP_URL`)**                                                             | `https://staging.handover.example.edu`                                                         | `https://app.handover.example.edu`                                                             |
| **API Origin (`VITE_API_BASE_URL`)**                                                             | `https://staging-api.handover.example.edu` (or same-origin `/api`)                             | `https://api.handover.example.edu` (or same-origin `/api`)                                     |
| **Supabase Project (Postgres + Auth)**                                                           | Dedicated Staging Supabase project (same cloud region as API)                                  | Dedicated Production Supabase project (same cloud region as API)                               |
| **Supabase Storage Bucket**                                                                      | Dedicated private staging bucket (`handover-submissions-staging`)                              | Dedicated private prod bucket (`handover-submissions`)                                         |
| **Database Connection**                                                                          | PgBouncer Transaction Pooler (`:6543`, `?sslmode=require`)                                     | PgBouncer Transaction Pooler (`:6543`, `?sslmode=require`)                                     |
| **Migration Connection (`DIRECT_URL`)**                                                          | Staging direct port `:5432`                                                                    | Production direct port `:5432` (CI/bastion only)                                               |
| **Secrets (`VAULT_ENCRYPTION_KEY`, `TEACHER_SCAN_INTERNAL_TOKEN`, `SUPABASE_SERVICE_ROLE_KEY`)** | Unique staging-only secrets                                                                    | Unique production-only secrets in secret manager                                               |
| **Cookies**                                                                                      | `COOKIE_SECURE=true`, `COOKIE_SAME_SITE=lax`, `COOKIE_DOMAIN=.staging.handover.example.edu`    | `COOKIE_SECURE=true`, `COOKIE_SAME_SITE=lax`, `COOKIE_DOMAIN=.handover.example.edu`            |
| **CORS (`ALLOWED_ORIGINS`)**                                                                     | Exact staging frontend origin only                                                             | Exact production frontend origin only                                                          |
| **Proxy Trust (`TRUST_PROXY_HOPS`)**                                                             | Exact proxy hop count (`1` behind single NGINX/ALB; `2` behind CDN + NGINX)                    | Exact proxy hop count                                                                          |
| **Storage & Forensics Safety**                                                                   | `STORAGE_DRIVER=supabase`, `ALLOW_FORENSICS_CLI_FALLBACK=false`, `TEACHER_SCAN_ENV=production` | `STORAGE_DRIVER=supabase`, `ALLOW_FORENSICS_CLI_FALLBACK=false`, `TEACHER_SCAN_ENV=production` |
| **Background Schedulers (`ENABLE_SCHEDULERS`)**                                                  | `true` (safe across replicas via `pg_try_advisory_xact_lock`, or pinned to 1 replica)          | `true` on designated worker/replica(s) (advisory-locked)                                       |
| **Load Testing (`ALLOW_STAGING_LOAD_TEST`)**                                                     | Permitted (`handover-staging.k6.js` with synthetic fixtures)                                   | **STRICTLY PROHIBITED** (script refuses non-staging hosts)                                     |

---

## 3. Zero-Downtime Deployment Runbook

1. **Pre-Deploy Gate:**
   - Confirm CI passes on the exact release commit (`typecheck`, `lint`, `build`, `npm test`, `npm audit --omit=dev --audit-level=high`, `py_compile`, `pip-audit --strict`).
   - Confirm `git ls-files ".env*" "uploads/"` returns only `.env.example`.
2. **Database Migrations (If Applicable):**
   - Take a verified pre-deploy backup (`docs/runbooks/database-production-operations.md`).
   - Run `npm run db:migrate` against `DIRECT_URL` (expand-and-contract compatible with both N-1 and N application code).
3. **Private Python Forensics Rolling Update:**
   - Deploy `forensics/` with `TEACHER_SCAN_ENV=production`, `TEACHER_SCAN_HOST=0.0.0.0` (on private network only), and `TEACHER_SCAN_INTERNAL_TOKEN`.
   - Verify `GET http://<private-forensics>:8000/health` returns `200` and `/docs` returns `404`.
4. **Express API Rolling Update (Replica by Replica):**
   - Drain Replica 1 from NGINX/ALB (`SIGTERM` -> stops accepting new jobs, drains in-flight verification workers up to 15s, closes idle HTTP sockets).
   - Start new Replica 1; wait for `GET /api/ready` → `200 { "status": "ready" }`.
   - Re-enable Replica 1 in load balancer; repeat for Replica 2 (and remaining replicas).
5. **Frontend SSR Deployment:**
   - Build with target `VITE_APP_ENV=production`, `VITE_APP_URL`, `VITE_API_BASE_URL`.
   - Deploy Nitro SSR output; confirm `/` returns `200`, `X-Frame-Options: DENY`, `Strict-Transport-Security`, and two consecutive requests produce distinct `nonce-...` values in `Content-Security-Policy`.
6. **Post-Deploy Smoke Verification:**
   - Verify `/healthz` (`200`), `/api/live` (`200`), `/api/ready` (`200`).
   - Run synthetic account smoke checks (sign in, session restore, read marks, preflight scan, sign out) and clean up synthetic test data.

---

## 4. Rollback Runbook

Trigger rollback immediately if `/api/ready` fails, 5xx error rate exceeds `1%`, or auth/RBAC/marks integrity regresses:

1. **Frontend:** Re-promote the previous known-good release artifact/deployment in Cloudflare/Vercel/Nitro (typically `< 60 s`).
2. **Backend API Replicas:** Roll back replicas one at a time to the previous release image/tag and verify `GET /api/ready` returns `200`.
3. **Forensics:** Revert `forensics/` service to the prior release tag and verify `/health` returns `200`.
4. **Database:** Only execute companion `.rollback.sql` (`docs/runbooks/database-production-operations.md`) if a schema change caused an unrecoverable failure; prefer forward fixes for data safety.
5. **Post-Rollback Audit:** Confirm `X-Request-Id` logs show zero 5xx spikes and file an incident post-mortem per `docs/runbooks/incident.md`.

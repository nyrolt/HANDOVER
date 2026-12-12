# Production Deployment & Private Forensics Architecture

## Services (Native Monorepo Architecture)
1. **Frontend SSR (`frontend/`, `@handover/frontend`)**: TanStack Start + Nitro production build (`npm run build`) served behind NGINX (`infrastructure/nginx/nginx.conf`) or deployed to Vercel (`infrastructure/scripts/prepare-vercel.js`). Sends per-request CSP nonces via `frontend/src/server.ts`.
2. **Backend API (`backend/`, `@handover/backend`)**: Express 5 modular monolith running on internal ports (`5000` or load-balanced replicas `5001`, `5002`) behind TLS-terminating NGINX (`infrastructure/nginx/nginx.conf`, `least_conn` + passive failover). Set `TRUST_PROXY_HOPS=1`, `STORAGE_DRIVER=supabase`, `ALLOW_FORENSICS_CLI_FALLBACK=false`, and a 32-byte `VAULT_ENCRYPTION_KEY`.
3. **Forensics Microservice (`forensics/app.py`)**: FastAPI service bound strictly to private loopback/internal VPC (`127.0.0.1:8000`), never exposed publicly, authenticated via `X-Teacher-Scan-Token` (`TEACHER_SCAN_INTERNAL_TOKEN`). In production (`NODE_ENV=production` or `TEACHER_SCAN_ENV=production`), `/docs`, `/redoc`, `/openapi.json`, and the standalone `/` HTML UI are disabled.

## Health & Readiness Probes
- **Backend Liveness**: `GET /api/live` → `200 OK` (`{ "status": "alive" }`, zero DB dependency)
- **Backend Readiness**: `GET /api/ready` → `200 OK` (`{ "status": "ready", "database": "ok" }`) or `503 Service Unavailable`
- **Backend Health**: `GET /api/health` → `200 OK`
- **Forensics Health**: `GET /health` → `200 OK` (`{ "status": "ok", "service": "teacher-scan" }`)
- **NGINX Gateway Health**: `GET /healthz` → `200 OK`

## Local Load-Balanced Verification
- Run `npm run dev:lb` to start two Express API replicas (`5001`, `5002`), Forensics (`8000`), Frontend (`5173`), and native NGINX (`127.0.0.1:8080`).
- Run `npm run lb:verify` to verify `/healthz`, parallel traffic distribution across replicas, and automatic failover.

## Backup, Restore & Custom SMTP
- **Backups**: Use Supabase automated daily backups + `pg_dump` before migrations; test restores into a staging branch/database quarterly.
- **Custom SMTP**: Configure Supabase Auth → Project Settings → SMTP with your verified domain's SPF/DKIM/DMARC records before production launch.

# Runbook: Operational Monitoring, Resilience & Disaster Recovery (Phase 8)

**Scope:** Health probes, request correlation, structured logging, error reporting, load-balancer failover, graceful worker recovery, backup policy, and Disaster Recovery (DR) targets — strictly separating **verified evidence** from **assumed operational targets**.

---

## 1. Runtime Observability & Health Probe Contract

| Component / Signal                       | Implementation                                                              | Verified Behavior                                                                                                                                                                                                       |
| ---------------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Liveness Probe (`GET /api/live`)**     | `backend/src/app.ts`                                                        | Returns `200 { status: "alive", timestamp }` without DB dependency (safe for orchestrator liveness restarts).                                                                                                           |
| **Basic Health (`GET /api/health`)**     | `backend/src/app.ts`                                                        | Returns `200 { status: "ok", timestamp }` (backwards-compatible with NGINX & `lb:verify`).                                                                                                                              |
| **Deep Readiness (`GET /api/ready`)**    | `backend/src/app.ts` + `readiness.ts`                                       | Runs a 2s-bounded Postgres `SELECT 1` probe + non-blocking Forensics `/health` check; returns `200 ready`/`degraded` when DB is up and `503 not_ready` when DB is down (tested in `milestone2-p1-reliability.test.ts`). |
| **Edge LB Health (`GET /healthz`)**      | `infrastructure/nginx/nginx.conf` & `nginx.local.conf`                      | Direct NGINX `200 "ok\n"` response (verified in `npm run lb:verify`).                                                                                                                                                   |
| **Request Correlation (`X-Request-Id`)** | `backend/src/config/requestContext.ts`                                      | Accepts sanitized client `X-Request-Id` or generates a UUID per request, attaches it via `AsyncLocalStorage` to every log line and `ErrorReporter` payload, and echoes `X-Request-Id` on HTTP responses.                |
| **Structured JSON Logging**              | `backend/src/config/logger.ts`                                              | Emits single-line JSON (`timestamp`, `level`, `message`, `requestId`, `userId`, `role`, redacted `metadata`) with zero raw `console.*` calls outside `logger.ts`.                                                       |
| **Pluggable Error Reporting**            | `backend/src/config/errorReporter.ts` & `frontend/src/lib/error-capture.ts` | Dependency-free sink interface (`setErrorReporter` / `setClientErrorReporter`) ready to forward exceptions to Sentry/Datadog/OpenTelemetry without vendor lock-in.                                                      |

---

## 2. Resilience, Failover & Graceful Shutdown Validation

| Mechanism                                          | Implementation                                                                                                                                 | Verification Status                                                                                                                             |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| **Load-Balancer Distribution & Failover**          | NGINX `least_conn` + `proxy_next_upstream error timeout invalid_header http_502 http_503 http_504`                                             | **VERIFIED** (`npm run lb:verify`: `12/12` split across `:5001`/`:5002`, `6/6` automatic failover to `:5002` immediately upon killing `:5001`). |
| **Multi-Replica Scheduler Coordination**           | `backend/src/jobs/schedulerLock.ts` (`pg_try_advisory_xact_lock`, PgBouncer transaction-pooler safe)                                           | **VERIFIED** (`milestone2-p1-integration.test.ts` proves deterministic mutual exclusion across all 4 periodic schedulers).                      |
| **Worker Recovery After Crash / Restart**          | `VerificationQueueService.recoverStaleJobs()` + `hasReadyPendingJobs()` on boot and 5-min schedule                                             | **VERIFIED** (Unit & integration tested: stale `PROCESSING` jobs and backed-off `PENDING` retries are reclaimed automatically).                 |
| **Graceful Shutdown Drain (`SIGTERM` / `SIGINT`)** | `backend/src/server.ts` (`isShuttingDown` guard, `closeIdleConnections()`, `stopAcceptingJobs()`, `drainActiveWorkers(15_000)`, DB pool close) | **VERIFIED** (`milestone2-p1-reliability.test.ts` + live `lb:verify` teardown).                                                                 |

---

## 3. Disaster Recovery (DR) Runbook — Assumed Targets vs. Measured Evidence

> **Transparency Rule:** The table below explicitly distinguishes **assumed production targets** (which depend on Supabase plan tier and hosting provider configuration) from **empirically measured local/staging results**.

| Scenario                                                                   | Assumed Target RTO            | Assumed Target RPO                                                         | Empirically Measured Result                                                                                                        | Status                            |
| -------------------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| **Single Express API Replica Failure**                                     | `< 10 s`                      | `0` (stateless replicas)                                                   | **`< 1 s`** (`6/6` requests succeeded via surviving replica `:5002` on `:5001` kill in `lb:verify`)                                | **VERIFIED (Local Native NGINX)** |
| **Forensics Microservice Transient Outage**                                | `< 30 s` (restart)            | `0`                                                                        | `/api/ready` degrades gracefully without crashing core academic APIs (`milestone2-p1-reliability.test.ts`)                         | **VERIFIED (Automated Test)**     |
| **Application Bad Release Rollback**                                       | `< 5 min`                     | `0`                                                                        | Not yet timed on production hosting                                                                                                | **PENDING OWNER ACTION**          |
| **PostgreSQL Accidental Data Loss / Corruption (PITR / Snapshot Restore)** | `< 30 min` _(assumed target)_ | `≤ 5 min` with Supabase Pro PITR _(or `≤ 24 h` with daily snapshots only)_ | **NOT YET MEASURED** (`pg_dump`/`psql` absent on dev workstation; restore drill into isolated recovery DB required before go-live) | **PENDING OWNER ACTION**          |
| **Supabase Storage Object Deletion / Corruption**                          | `< 30 min` _(assumed target)_ | `≤ 24 h` _(bucket versioning is currently `DISABLED`)_                     | **NOT YET MEASURED** (Enable bucket versioning or cross-bucket daily sync if lower RPO is required)                                | **PENDING OWNER ACTION**          |

---

## 4. Mandatory Pre-Launch Backup & Restore Drill Procedure

Before public institutional launch, operations must execute and log at least **one timed restore drill** into an isolated staging/recovery database:

1. Verify Supabase Dashboard → **Database → Backups** shows active automated daily backups (and PITR enabled for institutional production workloads).
2. Capture a logical snapshot from `DIRECT_URL` (`pg_dump --format=custom --no-owner --no-acl`).
3. Restore the snapshot into a fresh, isolated recovery database (`pg_restore --clean --no-acl --no-owner`).
4. Measure and record wall-clock **actual RTO** and verify:
   - `24 / 24` tables exist with `rowsecurity = true`.
   - Row counts for `users`, `sections`, `students`, `marks`, `assignments`, `assignment_submissions`, and `marketplace_listings` match pre-backup counts.
   - A sample tenant-isolated query returns expected results.
5. Delete the temporary recovery database after recording the measured RTO/RPO in the release log.

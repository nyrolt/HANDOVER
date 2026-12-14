# Handover — 5-Stage Server & Database Firewall Architecture

This document summarizes the defense-in-depth **5-Stage Server Firewall** and **5-Stage Database Firewall** protecting Handover across NGINX, Express 5, and Supabase PostgreSQL.

---

## 1. 5-Stage Server Firewall

Mounted in [backend/src/app.ts](../../backend/src/app.ts) (`preParseFirewall` before body parsers, `postParseFirewall` after body parsers) and paired with [infrastructure/nginx/nginx.conf](../../infrastructure/nginx/nginx.conf).

| Stage       | Layer & Responsibility                                | Implementation                                                                                                                                                                                                                                                                        | Configuration / Controls                                                                                                |
| ----------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| **Stage 1** | **Edge Volumetric & Flood Protection**                | NGINX `limit_req_zone`, `limit_conn_zone`, Slowloris timeouts (`10s` header/body) + Express `checkEdgeBurstLimit()` pre-parse IP burst guard (`429` + `Retry-After`).                                                                                                                 | `FIREWALL_STAGE1_ENABLED` (default `true`), `FIREWALL_EDGE_MAX_REQ_PER_MIN` (default `600`).                            |
| **Stage 2** | **Network, IPv4 CIDR Filtering & Method Restriction** | NGINX `geo $blocked_ip` + Express `matchesIpOrCidr()` exact IP & IPv4 CIDR denylist/allowlist (`403`) + HTTP method restriction blocking `TRACE`, `TRACK`, `CONNECT` (`405`).                                                                                                         | `FIREWALL_DENY_IPS` (comma-separated IPs/CIDRs), `FIREWALL_ALLOW_IPS` (optional strict allowlist), `TRUST_PROXY_HOPS`.  |
| **Stage 3** | **Web Application Firewall (WAF)**                    | NGINX edge URI WAF + Express pre-parse URL/query inspection + post-parse JSON string body inspection (`403`) blocking SQLi, XSS (`<script`, `javascript:`), path traversal, and null bytes while exempting binary upload fields (`fileBase64`, `imageBase64`, `contentBase64`).       | Active on all routes; logs `firewall.phase3.waf_blocked` and `firewall.stage3.body_waf_blocked` to `public.audit_logs`. |
| **Stage 4** | **Deep Request Inspection & Anomaly Detection**       | Blocks automated scanners (`sqlmap`, `nikto`, `acunetix`, `nessus`, `masscan`, `nmap`, `dirbuster`, `gobuster`, `wpscan`, `nuclei`, `zgrab`), blocks prototype pollution (`__proto__`, `constructor`, `prototype`), and caps JSON nesting depth (`12`) and total object keys (`500`). | Active automatically; logs `firewall.phase4.*` and `firewall.stage4.*` to `public.audit_logs`.                          |
| **Stage 5** | **Egress Filtering & Outbound Response DLP**          | `assertAllowedEgressUrl()` blocks SSRF to cloud metadata (`169.254.169.254`, `metadata.google.internal`, `169.254.170.2`) and unapproved external hosts; `sanitizeEgressPayload()` wraps `res.json()` to strip sensitive secret keys and redact accidental `postgresql://` URIs.      | `EGRESS_ALLOWED_HOSTS` (optional extra allowed outbound hosts), per-request 128-bit CSP nonces + HSTS/XFO headers.      |

---

## 2. 5-Stage Database Firewall

Implemented in [backend/src/modules/security/databaseFirewall.ts](../../backend/src/modules/security/databaseFirewall.ts) and wired into [backend/src/config/database.ts](../../backend/src/config/database.ts) alongside PostgreSQL RLS (`database/migrations/0010_security_hardening_rls_ratelimit_audit.sql`).

| Stage          | Layer & Responsibility                    | Implementation                                                                                                                                                                                                                                                                                                                                                                              | Configuration / Controls                                                                                                                                             |
| -------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **DB Stage 1** | **Connection, TLS & Timeout Enforcement** | `validateDatabaseConnectionPolicy()` validates `DATABASE_URL` protocol, rejects `sslmode=disable`/`allow` in production, enforces DB host allowlist (`*.supabase.co`, `*.pooler.supabase.com`, `localhost`), and binds `ssl: "require"`, `max` pool ceiling, `statement_timeout`, and `idle_in_transaction_session_timeout` on the Postgres client.                                         | `DB_ALLOWED_HOSTS`, `DB_POOL_MAX` (`2..50`, default `10`), `DB_STATEMENT_TIMEOUT_MS` (default `15000`), `DB_IDLE_IN_TX_TIMEOUT_MS` (default `30000`).                |
| **DB Stage 2** | **Identity, RLS & Network Perimeter**     | `verifyDatabasePerimeter()` audits `24/24` public tables for `rowsecurity = true` and zero `anon`/`authenticated`/`PUBLIC` grants on sensitive tables (`user_sessions`, `token_blacklist`, `rate_limit_buckets`, `audit_logs`).                                                                                                                                                             | Pair with **Supabase Dashboard → Project Settings → Database → Network Restrictions** to restrict production DB ingress strictly to your API server egress IP CIDRs. |
| **DB Stage 3** | **SQL Query & Statement Guard**           | All application queries use `postgres.js` parameterized tagged templates; `assertSafeRuntimeSql()` blocks stacked SQL, runtime DDL (`DROP`/`TRUNCATE`/`ALTER ROLE`), dangerous PG functions (`pg_sleep`, `pg_read_file`, `COPY ... PROGRAM`, `dblink`), and unguarded broad `DELETE`/`UPDATE` (`WHERE 1=1` or missing `WHERE`); `assertSafeSqlIdentifier()` allowlists dynamic identifiers. | Logs `db.firewall.db_stage3_*` to `public.audit_logs`.                                                                                                               |
| **DB Stage 4** | **Tenant Scoping & Resource Quotas**      | `assertTenantScope()` enforces mandatory `institution_id` scoping on multi-tenant queries; `enforceQueryRowQuota()` caps query result sizes; `recordSlowQueryAnomaly()` flags queries exceeding `DB_SLOW_QUERY_MS` (default `2000 ms`).                                                                                                                                                     | `DB_SLOW_QUERY_MS` (default `2000`).                                                                                                                                 |
| **DB Stage 5** | **Database Egress DLP**                   | `redactSensitiveDbRow()` recursively strips internal/sensitive columns (`password_hash`, `token_hash`, `storage_path`, `stored_filename`, `encrypted_secret`, `service_role_key`) before serialization.                                                                                                                                                                                     | Works in tandem with explicit SQL column selection across all controllers.                                                                                           |

---

## 3. Live DB Stage 2 Perimeter Finding (Optional Defense-in-Depth SQL — Pending Owner Approval)

Read-only execution of `verifyDatabasePerimeter()` confirmed **`24/24` tables have RLS enabled** and `user_sessions` / `audit_logs` have zero `anon`/`authenticated` grants, while `public.token_blacklist` and `public.rate_limit_buckets` still retain default table-level grants for `anon`/`authenticated` (currently blocked by deny-by-default RLS). Upon explicit owner approval, tighten with:

```sql
REVOKE ALL ON TABLE public.token_blacklist, public.rate_limit_buckets FROM anon, authenticated, PUBLIC;
```

---

## 4. Verification

Run the dedicated automated security test suite:

```bash
npx --workspace=@handover/backend vitest run tests/security/five-stage-firewall.test.ts tests/security/security-architecture.test.ts
```

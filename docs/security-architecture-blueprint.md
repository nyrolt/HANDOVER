# Handover Security Architecture, Load Balancing & AI Document Scanner Blueprint

## 1. End-to-End Traffic Flow

```mermaid
flowchart LR
    Client["Browser / Mobile Client"] -->|TLS 1.3| LB["NGINX Load Balancer (infra/nginx/nginx.conf)"]
    LB -->|Phase 1: DDoS & Conn Limits| P2["Phase 2: IP Filtering & Port Isolation"]
    P2 -->|Phase 3: Edge + App WAF| P4["Phase 4: Deep Inspection & Anomaly Guard"]
    P4 --> API1["Node API Instance 1"]
    P4 --> API2["Node API Instance 2"]
    API1 --> Auth["3/Day Login Limiter + Token Blacklist + CSRF"]
    API2 --> Auth
    Auth --> Vault["AES-256-GCM Crypto Vault"]
    Auth --> Scanner["Subject-Isolated AI Document Scanner"]
    Scanner -->|Phase 5: Egress Allowlist| Forensics["Private Teacher Scan Service (127.0.0.1:8001)"]
    Vault --> PG["Supabase PostgreSQL (RLS Enabled on All Tables)"]
```

## 2. 5-Phase Defense-in-Depth Firewall
- **Phase 1 (Edge & DDoS)**: NGINX `limit_req_zone` / `limit_conn_zone` + Slowloris timeouts + Express `requestTimeout = 30s` and route-specific JSON body limits (`1mb` default, `8mb` marketplace, `15mb` scanner, `35mb` submissions).
- **Phase 2 (Network & IP Filtering)**: NGINX `geo $blocked_ip` + Express `FIREWALL_DENY_IPS` / `FIREWALL_ALLOW_IPS` (`server/middleware/firewall.ts`).
- **Phase 3 (WAF)**: Detects OWASP Top 10 signatures (SQLi, XSS `<script>`, path traversal `../`, null bytes) in URLs/queries/headers and logs `DENIED` audit events.
- **Phase 4 (Deep Request Inspection & Anomaly Detection)**: Blocks known vulnerability scanner User-Agents (`sqlmap`, `nikto`, `acunetix`, `nessus`, `masscan`) and prototype-pollution payloads (`__proto__`, `constructor`, `prototype`).
- **Phase 5 (Egress Filtering & DLP)**: `assertAllowedEgressUrl()` blocks SSRF to cloud metadata (`169.254.169.254`) and unapproved external hosts; response sanitization strips `X-Powered-By`, redacts secrets in audit logs, and attaches cryptographic per-request CSP nonces.

## 3. Authentication, 3/Day Login Lockout & Token Blacklisting
- **3/Day Login Rate Limit**: `PersistentRateLimiter` enforces a hard `3` failed attempts per `24 hours` (`86400s`) per account & IP (`LOGIN_MAX_ATTEMPTS_PER_DAY`, default `3`), returning `HTTP 429` with a `Retry-After` header.
- **Token Blacklisting**: `backend/services/tokenBlacklist.ts` stores SHA-256 hashed revoked tokens in `public.token_blacklist` with TTLs matching remaining session lifespan. Checked on every authenticated request.
- **Data Security**: Sensitive extracted document text is encrypted at rest with **AES-256-GCM** (`backend/services/cryptoVault.ts`, key via `DATA_ENCRYPTION_KEY`). All `public.*` Postgres tables enforce **Row-Level Security (RLS)**.

## 4. Setup Instructions
1. Place TLS 1.3 certificates at `/etc/nginx/certs/fullchain.pem` and `/etc/nginx/certs/privkey.pem`.
2. Set `DATA_ENCRYPTION_KEY` (32+ random bytes), `LOGIN_MAX_ATTEMPTS_PER_DAY=3`, `COOKIE_SECURE=true`, `COOKIE_SAMESITE=strict`, and `TEACHER_SCAN_INTERNAL_TOKEN`.
3. Validate NGINX config: `nginx -t -c /etc/nginx/nginx.conf && nginx -s reload`.

# Handover 5-Stage Defense-in-Depth Firewall Architecture

Handover enforces five distinct security layers from the public internet edge down to PostgreSQL row-level isolation. Each stage lives in its own directory so NGINX, host firewall, Express application guards, and database zero-trust boundaries can be audited independently.

## 1. Directory Map

```text
infrastructure/firewall/
├── README.md                              # Architecture map, port isolation matrix & status codes
├── stage1-edge/
│   ├── cloudflare-real-ip.conf            # Trusted Cloudflare IPv4/IPv6 CIDR restoration (CF-Connecting-IP)
│   └── edge-rules.md                      # Edge DDoS, TLS 1.2/1.3, Bot Fight & TRUST_PROXY_HOPS=2 guide
├── stage2-network/
│   ├── ufw-setup.sh                       # Default-deny host firewall (80/443 public; internal ports loopback-only)
│   └── fail2ban-jail.local                # Fail2Ban jails for SSH & repeated NGINX 403/429 scanners
├── stage3-nginx-waf/
│   ├── waf-zones.conf                     # http {} scanner UA maps, URI/QS trap maps & rate/conn zones
│   ├── waf-rules.conf                     # server {} method allowlist (405), dotfile/WAF blocks (403) & rate limits (429)
│   └── modsecurity.conf                   # Production OWASP ModSecurity v3 + CRS template (30 MiB limit)
└── stage5-data-zerotrust/
    ├── rls-verification.sql               # Read-only SQL audit checking RLS across all public tenant tables
    └── internal-boundaries.md             # Postgres RLS, TLS, Vault key, Supabase Storage & Forensics token rules

backend/src/middleware/stage4-app-firewall/
├── index.ts                               # Ordered Stage 4 Express middleware chain wired into app.ts
├── content-type.guard.ts                  # Write Content-Type allowlist (rejects unsupported types with 415)
├── payload-hygiene.guard.ts               # Prototype pollution, null-byte & JSON nesting depth (>12) guards
└── firewall-audit.ts                      # Non-blocking structured WAF_BLOCKED logger + security_audit_logs writer
```

## 2. Port Isolation Matrix

| Port | Service | Exposure | Enforced By |
| :--- | :--- | :--- | :--- |
| `80` / `443` | NGINX Edge Gateway (`nginx.conf`) | Public (Cloudflare/Edge only in prod) | Stage 1 Edge + Stage 2 UFW (`ufw-setup.sh`) |
| `8080` | Local NGINX Load Balancer (`nginx.local.conf`) | `127.0.0.1` loopback only | `listen 127.0.0.1:8080;` |
| `5000` / `5001` / `5002` | Express Backend API Replicas | Loopback / Private VPC only | `HOST=127.0.0.1` / Stage 2 UFW deny |
| `5173` / `3000` | React + TanStack Start SSR Frontend | Loopback / Private VPC only | `vite.config.ts` / Stage 2 UFW deny |
| `8000` | Python Forensics Microservice (`forensics/app.py`) | Loopback / Private HTTPS API only | `127.0.0.1:8000` + `X-Teacher-Scan-Token` |
| `5432` / `6543` | Supabase PostgreSQL (Direct / Transaction Pooler) | TLS-only (`sslmode=require`), never public to clients | Stage 5 DB Stage 1 Policy + RLS |

## 3. Deterministic HTTP Status Codes

| Status | Meaning | Triggering Stage(s) |
| :--- | :--- | :--- |
| `400` | Malformed payload / request framing / deep nesting / CRLF / null byte | Stage 3 NGINX, Stage 4 Express (`payload-hygiene.guard.ts`) |
| `401` | Unauthenticated / missing or expired session cookie / invalid Forensics token | Auth Middleware (`auth.middleware.ts`), Forensics `/api/inspect` |
| `403` | Blocked scanner UA, dotfile/exploit URI, prototype pollution, CSRF/CORS/RBAC denial, strike ban | Stage 3 NGINX (`waf-rules.conf`), Stage 4 Express (`payload-hygiene.guard.ts`, `csrf.middleware.ts`, `can()`) |
| `405` | Disallowed HTTP method (`TRACE`, `TRACK`, `CONNECT`, `PROPFIND`, etc.) | Stage 3 NGINX (`waf-rules.conf`), Express Stage 2 (`stage2.networkIp.ts`) |
| `415` | Unsupported `Content-Type` on state-changing write (`POST`/`PUT`/`PATCH`) | Stage 4 Express (`content-type.guard.ts`) |
| `429` | Rate limit, connection limit, or login brute-force lockout exceeded (`Retry-After`) | Stage 1 Edge, Stage 3 NGINX (`limit_req`/`limit_conn`), Express `PersistentRateLimiter` |

## 4. Local vs. Production Wiring

- **Local Native Load Balancer (`npm run dev:lb` / `npm run lb:verify`):**
  - `infrastructure/nginx/nginx.local.conf` includes `../firewall/stage3-nginx-waf/waf-zones.conf` inside `http {}` and `../firewall/stage3-nginx-waf/waf-rules.conf` inside `server {}`.
  - Runs strictly on `127.0.0.1:8080`, forwarding `/api/` to `127.0.0.1:5001` & `127.0.0.1:5002` (`TRUST_PROXY_HOPS=1`) and `/` to `127.0.0.1:5173`.
  - Never adds a static `Content-Security-Policy` header so `frontend/src/server.ts` preserves per-request cryptographic script nonces.
- **Production Gateway (`infrastructure/nginx/nginx.conf`):**
  - Includes `../firewall/stage1-edge/cloudflare-real-ip.conf`, `../firewall/stage3-nginx-waf/waf-zones.conf`, and `../firewall/stage3-nginx-waf/waf-rules.conf`.
  - Terminates TLS 1.3, redirects HTTP (`80`) → HTTPS (`443`), omits local debug headers (`X-LB-Upstream`), and pairs with `TRUST_PROXY_HOPS=2` when behind Cloudflare.

# Handover Security & Safe Deployment Guide

This guide documents safe local development settings, frontend/backend security headers, authentication controls, and mandatory production deployment settings.

## 1. Safe Local Development Settings

- **Loopback-only binding**:
  - Frontend dev server (`frontend/vite.config.ts`) binds strictly to `127.0.0.1:5173` (`preview` binds to `127.0.0.1:4173`).
  - Backend Express server (`backend/src/config/env.ts`) defaults to `127.0.0.1:5000` whenever `NODE_ENV !== "production"`.
  - Local production preview (`infrastructure/scripts/local-prod.js`) defaults `NITRO_HOST=127.0.0.1` and `HOST=127.0.0.1`.
  - **Never** expose the Vite dev server (`npm run dev`) to untrusted LANs or the public internet—dev servers intentionally serve unbundled source files, HMR sockets, and module metadata.
- **Dev filesystem restrictions**:
  - `frontend/vite.config.ts` denies access to `.env`, `.env.*`, `*.pem`, `*.key`, and `.git` via `server.fs.deny` and sets `build.sourcemap: false` so production builds do not publish source maps or local filesystem paths.
- **Secrets hygiene**:
  - Keep `.env` local and untracked. Never commit real credentials or database URLs.

## 2. Production Frontend Security Headers & Content Security Policy

- **Dynamic SSR responses (`frontend/src/server.ts` + `frontend/src/lib/security-headers.ts`)**:
  - Generates a cryptographic 128-bit per-request `nonce` (`Web Crypto`), injects `nonce="..."` into all TanStack Start SSR `<script>` tags, and emits:
    - `Content-Security-Policy`:
      - `default-src 'self'`
      - `script-src 'self' 'nonce-<per-request-nonce>'` (no `'unsafe-inline'`, no `'unsafe-eval'`)
      - `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com` *(justified: required by Google Fonts CSS in `__root.tsx` and runtime inline styles emitted by Radix/Tailwind/Framer Motion)*
      - `font-src 'self' data: https://fonts.gstatic.com`
      - `img-src 'self' data: blob: <API_ORIGIN>`
      - `connect-src 'self' https://*.supabase.co <API_ORIGIN>`
      - `frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'`
      - `upgrade-insecure-requests` (on HTTPS requests)
    - `X-Frame-Options: DENY`
    - `X-Content-Type-Options: nosniff`
    - `Referrer-Policy: strict-origin-when-cross-origin`
    - `Permissions-Policy: camera=(), microphone=(), geolocation=()`
    - `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload` (on HTTPS requests)
- **Static hosting fallbacks**:
  - `frontend/public/_headers` (Cloudflare Pages/Workers static assets) and `vercel.json` (Vercel) mirror these security headers for static responses.
  - Set `VITE_API_BASE_URL` (or `API_ORIGIN`) in the hosting environment so cross-origin API calls are allowed by `connect-src` and `img-src` without hardcoding domains.

## 3. Production Backend Environment Checklist

Before deploying to production, verify every variable below:

| Variable | Required Production Setting |
| :--- | :--- |
| `NODE_ENV` | `production` |
| `HOST` | `0.0.0.0` (behind private network / reverse proxy only) |
| `TRUST_PROXY_HOPS` | Exact proxy hop count (`1` for NGINX/ALB → Express; `2` for Cloudflare → NGINX → Express) |
| `ALLOWED_ORIGINS` | Exact comma-separated frontend origins (e.g. `https://app.college.edu`) — never `*` |
| `COOKIE_SECURE` | `true` |
| `COOKIE_SAMESITE` | `lax` (same-site or sibling subdomains `app.`/`api.`) or `strict` |
| `COOKIE_DOMAIN` | `.college.edu` if frontend and API share sibling subdomains; omit if same origin |
| `VAULT_ENCRYPTION_KEY` | 32-byte (64-char hex or base64) random secret; server fails fast in production if missing |
| `STORAGE_DRIVER` | `supabase` (with a **private** Supabase Storage bucket such as `handover-submissions`) |
| `TEACHER_SCAN_INTERNAL_TOKEN` | High-entropy shared secret between Express API and private Python Forensics service |
| `ALLOW_FORENSICS_CLI_FALLBACK` | Omit or `false` in production |
| `DATABASE_URL` | Supabase Postgres **Transaction Pooler (port 6543)** over TLS (`ssl=require`) |

## 4. Authentication, Rate Limiting, CSRF & Multi-Tenant Controls

- **Sessions**: Opaque 256-bit random tokens hashed with SHA-256 in `public.user_sessions`, delivered via `HttpOnly` cookies, with explicit revocation via `POST /api/auth/logout`, `POST /api/auth/logout-all`, and `public.token_blacklist`.
- **Anti-DoS Login Lockout**: Failed login attempts are tracked persistently in Postgres across three scopes:
  1. `(clientIp, email)` composite bucket (default 8 failures / 15 min) — stops brute force from an IP without allowing a remote attacker to lock out a legitimate user on another IP or locking out other students on campus NAT Wi-Fi.
  2. Global `email` ceiling (default 25 failures / 15 min) — bounds distributed credential stuffing across IPs.
  3. Per-IP ceiling (default 100 failures / 15 min) — bounds password spraying.
  All 429 responses emit a `Retry-After` header and record a security audit log entry.
- **CSRF**: Origin/Referer allowlist + timing-safe double-submit `handover_csrf` / `X-CSRF-Token` validation on all state-changing endpoints.
- **Authorization**: Centralized `can()` / `assertCan()` + Postgres Row-Level Security (RLS) + institution/section ownership checks enforced server-side.

## 5. Native NGINX Load Balancer (Local & Production)

### Local Native Multi-Replica Mode (`npm run dev:lb`)
Run Handover locally behind a real native NGINX load balancer (no Docker required):

1. Install native NGINX (if not already installed):
   - Windows: `winget install nginxinc.nginx`
   - macOS: `brew install nginx`
   - Linux (Ubuntu/Debian): `sudo apt install nginx`
   *(Optionally point `NGINX_BIN` to your `nginx` executable if it is not on `PATH`.)*
2. Start the load-balanced stack:
   ```bash
   npm run dev:lb
   ```
   This starts two Express API replicas (`127.0.0.1:5001` and `127.0.0.1:5002` with `TRUST_PROXY_HOPS=1`), the Python forensics service (`127.0.0.1:8000`), the frontend (`127.0.0.1:5173` with `VITE_API_BASE_URL=http://localhost:8080`), and NGINX (`infrastructure/nginx/nginx.local.conf`) on `http://127.0.0.1:8080`.
3. Verify distribution and automatic failover automatically:
   ```bash
   npm run lb:verify
   ```
   Runtime logs, temp files, and the PID file are written inside gitignored `.nginx-runtime/`.

### Production NGINX Deployment (`infrastructure/nginx/nginx.conf`)
- **Shared Storage Required**: Before running 2+ backend replicas, set `STORAGE_DRIVER=supabase` with a private Supabase Storage bucket so files uploaded on one replica are readable and verifiable on every replica.
- **Upstreams**: Replace `server backend:5000` / `server frontend:3000` in `infrastructure/nginx/nginx.conf` with your private network host/IP:port replicas (each running with `max_fails=3 fail_timeout=30s` under `least_conn`).
- **TLS & Headers**: Provision TLS 1.3 certificates at `/etc/nginx/certs/fullchain.pem` and `privkey.pem`, set `TRUST_PROXY_HOPS` to match your proxy hop count (`1` for NGINX → Express, `2` for Cloudflare → NGINX → Express), and keep `Content-Security-Policy` emitted dynamically with per-request nonces by Node (`frontend/src/server.ts` / `backend/src/middleware/firewall.middleware.ts`) rather than statically in `nginx.conf`.
- **No Debug Headers**: Never copy `X-LB-Upstream` from `nginx.local.conf` into production `nginx.conf`.

## 6. 5-Stage Firewall Architecture Layout

All firewall controls are organized into five self-documenting stage directories (see `infrastructure/firewall/README.md` for the full port matrix and deterministic status codes):

1. **Stage 1 — Edge (`infrastructure/firewall/stage1-edge/`)**:
   - `cloudflare-real-ip.conf`: Included by `infrastructure/nginx/nginx.conf` to restore real client IPs from `CF-Connecting-IP` strictly from Cloudflare CIDR ranges.
   - `edge-rules.md`: Production Cloudflare / Cloud LB DDoS, TLS 1.2/1.3, Bot Fight, and `TRUST_PROXY_HOPS=2` configuration.
2. **Stage 2 — Host Network (`infrastructure/firewall/stage2-network/`)**:
   - `ufw-setup.sh`: Default-deny host firewall allowing only TCP `80`/`443` and rate-limited SSH while keeping `:3000`, `:5000–5002`, `:5173`, `:8000`, and `:5432/:6543` private/loopback-only.
   - `fail2ban-jail.local`: Production Fail2Ban jails for SSH and repeated NGINX `403`/`429` scanners.
3. **Stage 3 — NGINX WAF (`infrastructure/firewall/stage3-nginx-waf/`)**:
   - `waf-zones.conf` & `waf-rules.conf`: Included by both `infrastructure/nginx/nginx.local.conf` and `infrastructure/nginx/nginx.conf` to enforce the HTTP method allowlist (`405`), dotfile/scanner/URI/query traps (`403`), and `limit_req` / `limit_conn` caps (`429`) without adding any static CSP header.
   - `modsecurity.conf`: Production OWASP ModSecurity v3 + CRS template (`SecRuleEngine DetectionOnly`, `SecRequestBodyLimit 31457280`).
4. **Stage 4 — Express Application Firewall (`backend/src/middleware/stage4-app-firewall/`)**:
   - `index.ts`: Ordered Stage 4 middleware chain wired into `backend/src/app.ts` immediately after JSON/urlencoded body parsing.
   - `content-type.guard.ts`: Enforces allowed write Content-Types (`application/json`, `multipart/form-data`, `application/x-www-form-urlencoded`) and rejects unsupported write media types with `415`.
   - `payload-hygiene.guard.ts`: Blocks prototype pollution (`__proto__`, `constructor`, `prototype`), null bytes (`\0` / `%00`), and JSON nesting deeper than 12 levels while exempting legitimate multipart file uploads.
   - `firewall-audit.ts`: Non-blocking structured `WAF_BLOCKED` logger & `security_audit_logs` writer.
5. **Stage 5 — Data & Internal Zero-Trust (`infrastructure/firewall/stage5-data-zerotrust/` + `backend/src/modules/security/databaseFirewall.ts`)**:
   - `rls-verification.sql`: Read-only SQL verification query confirming RLS across all `public` tenant tables.
   - `internal-boundaries.md`: PostgreSQL TLS (`sslmode=require`), `VAULT_ENCRYPTION_KEY`, private `STORAGE_DRIVER=supabase`, and `TEACHER_SCAN_INTERNAL_TOKEN` boundary policies.


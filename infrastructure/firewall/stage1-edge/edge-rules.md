# Stage 1 — Edge Firewall & DDoS Protection Rules (Cloudflare / Cloud LB)

This stage terminates hostile volumetric traffic before it reaches the origin NGINX host.

## 1. TLS & Transport Policy
- **Minimum TLS Version:** `TLS 1.2` (prefer `TLS 1.3` with 0-RTT disabled on state-changing `/api/` routes).
- **SSL/TLS Mode:** `Full (Strict)` using valid origin certificates on NGINX (`/etc/nginx/certs/fullchain.pem`).
- **Always Use HTTPS:** Enabled (`301` redirect from HTTP port 80 to HTTPS port 443).
- **HSTS:** Handled consistently with origin (`max-age=63072000; includeSubDomains; preload`).

## 2. Volumetric DDoS & Bot Mitigation
- **Managed DDoS Protection:** L3/L4 SYN-flood and L7 HTTP flood protection set to High sensitivity on `/api/auth/*` and `/api/submissions*`.
- **Bot Fight Mode / Super Bot Fight Mode:** Challenge definitely automated traffic targeting `/api/auth/login`, `/api/auth/register`, and `/api/auth/forgot-password`.
- **Edge Rate Limiting Rules:**
  - `/api/auth/login` & `/api/auth/register`: `30 req/min` per IP → `429 Too Many Requests`.
  - `/api/submissions*` & `/api/verification/bulk`: `20 req/min` per IP → `429 Too Many Requests`.
  - Global `/api/*`: `300 req/min` per IP burst allowance for shared campus NAT networks.

## 3. Real Client IP Restoration & Express `TRUST_PROXY_HOPS`
- NGINX includes `infrastructure/firewall/stage1-edge/cloudflare-real-ip.conf` to trust **only** Cloudflare CIDR ranges and restore the true client IP from `CF-Connecting-IP`.
- **Origin Firewall Lock:** Restrict origin TCP `443` in Stage 2 (`ufw-setup.sh`) or your Cloud Security Group to Cloudflare/LB source IPs so attackers cannot bypass Stage 1 by hitting the origin IP directly.
- **Express Configuration (`backend/src/config/env.ts`):**
  - Direct NGINX → Express (1 proxy hop): set `TRUST_PROXY_HOPS=1`.
  - Cloudflare / Cloud LB → NGINX → Express (2 proxy hops): set **`TRUST_PROXY_HOPS=2`**.
  - Never set `trust proxy` to `true` (unbounded), which would allow clients to spoof `X-Forwarded-For` and bypass login rate limits.

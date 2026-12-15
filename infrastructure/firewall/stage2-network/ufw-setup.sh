#!/usr/bin/env bash
# Handover Stage 2 — Host Network Firewall (UFW)
# Default-deny inbound policy exposing ONLY HTTP/HTTPS (80/443) and rate-limited SSH.
# Keeps Express (:5000/:5001/:5002), Frontend (:3000/:5173), Forensics (:8000),
# and Database (:5432/:6543) strictly loopback / private-network only.

set -euo pipefail

SSH_PORT="${SSH_PORT:-22}"
ADMIN_SSH_CIDR="${ADMIN_SSH_CIDR:-}"

echo "[stage2-network] Configuring UFW default-deny firewall for Handover..."

ufw --force reset
ufw default deny incoming
ufw default allow outgoing

# Public HTTP/HTTPS entrypoint (NGINX Stage 3 only)
ufw allow 80/tcp comment "Handover NGINX HTTP redirect"
ufw allow 443/tcp comment "Handover NGINX HTTPS TLS 1.3"

# Rate-limited Admin SSH (restrict to ADMIN_SSH_CIDR in production whenever possible)
if [[ -n "${ADMIN_SSH_CIDR}" ]]; then
  ufw limit from "${ADMIN_SSH_CIDR}" to any port "${SSH_PORT}" proto tcp comment "Handover Admin SSH (CIDR-restricted)"
else
  ufw limit "${SSH_PORT}/tcp" comment "Handover Admin SSH (rate-limited)"
fi

# Explicitly deny direct external access to internal application & data ports
for internal_port in 3000 5000 5001 5002 5173 5432 6543 8000; do
  ufw deny "${internal_port}/tcp" comment "Handover internal-only port ${internal_port}"
done

ufw logging on
ufw --force enable
ufw status verbose

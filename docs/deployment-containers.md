# Container Deployment & Private Scanner Architecture

## Services
1. **Node API (`server`)**: Exposes port `5000` behind a TLS-terminating reverse proxy (Nginx / Caddy / Cloudflare Tunnel).
2. **Teacher Scan (`Teacher Scan/app.py`)**: Runs on a private internal Docker network (`127.0.0.1` or `http://scanner:8000`), never exposed publicly, protected by `TEACHER_SCAN_INTERNAL_TOKEN`.

## Health Checks
- **Node API**: `GET /api/health` → `200 OK`
- **Teacher Scan**: `HEAD /docs` → `200 OK`

## Backup, Restore & Custom SMTP
- **Backups**: Use Supabase automated daily backups + `pg_dump` before migrations; test restores into a staging branch/database quarterly.
- **Custom SMTP**: Configure Supabase Auth → Project Settings → SMTP with your verified domain's SPF/DKIM/DMARC records before production launch.

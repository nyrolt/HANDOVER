# Handover — Isolated Cloud Staging Environment Templates

This directory contains **strictly separated, placeholder-only** environment templates for the three runtime tiers of the Handover staging stack:

| Template                        | Target Tier                                                | Secret Scope (Least Privilege)                                                                                 |
| ------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `env.frontend.staging.example`  | React 19 + TanStack Start SSR (`@handover/frontend`)       | Public `VITE_*` & Nitro runtime only — **zero** DB, Supabase service-role, Vault, or Forensics secrets         |
| `env.backend.staging.example`   | Express 5 API Replicas (`@handover/backend`, ≥ 2 replicas) | Staging Supabase Postgres/Auth/Storage, Staging `VAULT_ENCRYPTION_KEY`, internal Forensics URL & token         |
| `env.forensics.staging.example` | Private Python FastAPI Forensics (`forensics/app.py`)      | **Only** `TEACHER_SCAN_ENV=production` and `TEACHER_SCAN_INTERNAL_TOKEN` — **zero** DB or Supabase credentials |

## Mandatory Rules

1. **Never commit populated staging `.env` files.** Inject real values exclusively through your selected cloud provider's secret manager.
2. **Never reuse production secrets or databases** in staging. Staging requires its own Supabase project, private bucket (`handover-submissions-staging`), Vault key, and Forensics token.
3. **Co-locate API replicas and Staging Supabase in the same cloud region** so `k6` ordinary API latency passes `p95 < 350 ms`.
4. **Keep Python Forensics private** (internal VPC/mesh only, zero public ingress) with `TEACHER_SCAN_ENV=production`.
5. **Exact env var casing:** Note `COOKIE_SAMESITE` (no second underscore, matching `backend/src/config/env.ts:52`).

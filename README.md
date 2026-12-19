# Handover — College Teacher & Student Management System

A clean, modular SaaS platform for college faculty and students to replace fragmented Excel spreadsheets with a spreadsheet-first academic workspace, smart coursework submissions, automated document conversion, bulk verification, and forensic edit detection.

---

## Key Features

### 1. Teacher Dashboard (Full Management Control)

- **Spreadsheet-First Student Management**:
  - Interactive gradebook (`Roll No | Student Name | Email | Project Group | Internal (/20) | Lab (/20) | Practical (/20) | Project (/20) | Total (/80) | Grade | Actions`) with inline editing, keyboard navigation (`Tab` / `Enter`), and CSV Import/Export.
- **Section & Roster Management**:
  - Multi-tenant class sections (`sectionId`) with isolated rosters, assignments, and group projects.
- **Assignment Management, Bulk Verification & Forensics**:
  - Create coursework assignments with deadlines, accepted file formats, and 25 MB upload limits.
  - Inspect student submissions in the **Bulk Verification Modal** with automated verification scores, similarity checks, PDF conversion previews, and **Teacher Scan Word/PDF Edit Prediction** (`EDITED` vs `ORIGINAL`, author mismatch detection, editing time, and revision history).
  - Queue-based batch verification and one-click **Marks Reconciliation** alerts linking verified submissions to continuous marks.
- **Group Projects, Reports & Announcements**:
  - Manage official project groups, review student team proposals, view grade analytics, and broadcast section notices.

### 2. Student Portal (Scoped Access)

- **Smart Assignment Submission & Preflight Scan**:
  - Dedicated **Scan File** preflight button beside every assignment and group project file upload to check integrity, readability, size, format, and forensics before submitting.
  - Automatic DOCX/TXT/Image conversion to PDF during submission.
- **Academic Standing (Read-Only)**:
  - Private continuous marks breakdown (strictly scoped by `studentId` to prevent cross-student data leakage).
- **Group Projects, Marketplace & Announcements**:
  - Propose collaborative teams, view faculty circulars, and use the student-only **Peer Marketplace** (buy/rent/wanted listings with image uploads, hidden from faculty).

### 3. Institution Admin Console & Security Architecture

- **Admin Portal (`/dashboard` & `/admin`)**: Provision faculty/admin accounts and inspect filterable **Security Audit Logs**.
- **Account Self-Service**: Supabase-backed forgot/reset password (enforcing recovery-only `amr: recovery` JWTs and single-use replay blocking), verification email resend, and server-side Active Sessions management (`Sign Out All Devices`).
- **5-Stage Server & Database Firewall**: NGINX + Express pre/post-parse volumetric burst, IPv4 CIDR allow/deny, URL+body WAF, scanner/anomaly guard, SSRF+response DLP, paired with a 5-stage PostgreSQL firewall (`ssl: "require"`, host allowlist, `statement_timeout`/`idle_in_transaction_session_timeout`, `24/24` RLS perimeter verification, runtime SQL/identifier guards, tenant quotas, and DB egress DLP).
- **PostgreSQL RLS Scope (Current State)**: Row-Level Security is enabled on all `24/24` `public` tables with zero policies defined, which acts as a deny-by-default barrier blocking direct Supabase PostgREST (`anon`/`authenticated`) access. The Express backend currently connects as the `postgres` role (`rolbypassrls = true`), so RLS is bypassed for backend queries. Multi-tenant isolation (`institution_id` / `section_id`) and authorization are enforced exclusively in the backend application layer via RBAC (`can()`) and scoped SQL `WHERE` clauses.

---

## Project Directory Structure

```text
handover/
├── .github/workflows/          # CI (typecheck, lint, build, tests, py_compile) & Security Scan
├── frontend/                   # @handover/frontend — React 19 + TanStack Start SSR + Tailwind v4
│   ├── public/                 # _headers, robots.txt, icons & logo
│   └── src/
│       ├── routes/             # TanStack file-based routes (/, /auth, /dashboard, /admin, /scanner)
│       ├── components/         # Shared UI primitives (ui/), layout/, and common/
│       ├── features/           # Domain slices (auth, dashboard, roster, marks, submissions, projects, announcements, marketplace, scanner, profile)
│       ├── services/           # API client, auth, academicApi, submissionsApi, browser CSV export
│       ├── styles/             # styles.css & executive-theme.css
│       └── types/              # Re-exports @handover/shared
├── backend/                    # @handover/backend — Unified Express 5 REST API & test suites
│   ├── src/
│   │   ├── config/             # env.ts, paths.ts, database.ts, logger.ts
│   │   ├── middleware/         # firewall, csrf, auth, errorHandler
│   │   ├── modules/            # auth, admin, academic, submissions, marketplace, scanner, security
│   │   ├── queues/             # verification.queue.ts
│   │   ├── jobs/               # reconciliation.job.ts
│   │   ├── integrations/       # fileStorage, fileConverter, pythonForensics
│   │   ├── routes/             # Centralized API route table (/api/*)
│   │   ├── app.ts              # Express app factory
│   │   └── server.ts           # Boot validation, listener & graceful shutdown
│   └── tests/                  # unit/, integration/, security/, and e2e/ suites (Vitest + tsx)
├── shared/                     # @handover/shared — Canonical types, Zod validators, RBAC can(), grading/CSV helpers
├── database/                   # PostgreSQL / Supabase schemas, migrations (0002–0012 + rollbacks), migrate.ts & seeds
├── forensics/                  # Python FastAPI & CLI document forensics engine (port 8000)
│   ├── app.py                  # OOXML & PDF deep metadata inspector + edit prediction engine
│   ├── index.html              # Standalone forensics inspector UI
│   └── requirements.txt        # Pinned Python dependencies
├── infrastructure/             # NGINX TLS 1.3 gateway & Node/Vercel build scripts
└── docs/                       # System architecture, security threat model, runbooks, ADRs & archive/
```

---

## Running the Project

### 1. Start Everything (Recommended)

From the repository root (`handover/`):

```powershell
npm run dev
```

This runs all three tiers concurrently:

- **Frontend Web App**: `http://localhost:5173`
- **Backend REST API**: `http://localhost:5000` (`/api/health`)
- **Teacher Scan Forensics**: `http://127.0.0.1:8000` (`/docs` for Swagger API)

### 2. Run Individual Tiers

```powershell
# Backend API server (port 5000)
npm run dev:backend

# Frontend React app (port 5173)
npm run dev:frontend

# Python forensics service (port 8000)
npm run dev:forensics
```

### 3. Production Mode Locally

Build the frontend into a local Node SSR production server and start all three tiers (`NODE_ENV=production`):

```powershell
npm run build:local
npm start
```

Or run each production service individually:

```powershell
npm run start:backend    # Express API (NODE_ENV=production, port 5000)
npm run start:frontend   # Built Nitro Node SSR frontend (port 5173)
npm run start:forensics  # Forensics FastAPI + Uvicorn (port 8000)
```

### 4. Testing, Linting, Database & Cloud Production Build

```powershell
# Typecheck shared, backend, and frontend workspaces
npm run typecheck

# Lint entire workspace
npm run lint

# Run safe offline tests (frontend + mocked backend unit/RBAC suites; never touches DB)
npm test

# Run offline backend unit/RBAC tests only
npm run test:unit

# Run the 15 database-backed backend integration & security tests (requires TEST_DATABASE_URL)
npm run test:db

# Run live E2E HTTP verification
npm run test:e2e
```

**Test Database Guard**: `npm test` and `npm run test:unit` run only offline, mocked suites and never contact PostgreSQL. The 15 database-backed integration and security test files live under `npm run test:db` and require an explicit `TEST_DATABASE_URL` environment variable pointing to a dedicated test database. Under Vitest, [backend/tests/setup.ts](backend/tests/setup.ts) and [backend/src/config/database.ts](backend/src/config/database.ts) prevent `.env`'s `DATABASE_URL` from being used; if `TEST_DATABASE_URL` is unset, any DB test fails closed with `"Set TEST_DATABASE_URL to run DB tests"` without opening a connection.

```powershell
# Apply pending database migrations
npm run db:migrate

# Start local multi-replica load-balanced stack (NGINX :8080 -> 2x Express + Frontend + Forensics)
npm run dev:lb

# Verify live load-balancer distribution, automatic failover & rotating CSP nonces
npm run lb:verify

# Run multi-replica local staging benchmark
npm run load:benchmark

# Production build (Vite + Nitro + Vercel output prep)
npm run build
```

---

## Tech Stack

- **Frontend**: React 19, TypeScript, TanStack Start & Router, Tailwind CSS v4, Radix UI / Shadcn, Lucide Icons
- **Backend**: Node.js, Express 5, TypeScript, Zod, Centralized RBAC (`can()`), Supabase PostgreSQL
- **Shared Package (`@handover/shared`)**: Canonical TypeScript domain types, Zod schemas, RBAC permissions, and grading/CSV helpers
- **Forensics Engine (`forensics/`)**: Python 3, FastAPI, Uvicorn, `pypdf`, Pillow, PyMuPDF, RapidOCR
- **Testing**: Vitest, Supertest/E2E HTTP verification

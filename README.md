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
- **Group Project Proposals & Announcements**:
  - Propose collaborative teams and view faculty circulars.

---

## Project Directory Structure

```text
handover/
├── frontend/                   # React 19 + TanStack Start/Router + Tailwind v4 UI (port 5173)
│   ├── public/                 # Static icons, logo, standalone assets
│   └── src/
│       ├── components/         # Teacher, student, layout, common (PreflightScanControl), UI primitives
│       ├── routes/             # TanStack file-based routes (/, /auth, /dashboard)
│       ├── services/           # Frontend API clients, local state sync, auth & RBAC helpers
│       └── types/              # Shared frontend TypeScript types
├── backend/                    # Pure TypeScript domain core, controllers, RBAC & Vitest suite
│   ├── controllers/            # Auth, teacher, student, marks, submission & verification handlers
│   ├── data/                   # JSON store persistence (handover-store.json)
│   ├── db/                     # Database bridge
│   ├── middleware/             # Auth & RBAC enforcement middleware
│   ├── models/                 # Canonical TypeScript data models
│   ├── services/               # Permissions (can()), validators (Zod), auth, rate limiter, db
│   └── test/                   # Automated unit & integration tests (Vitest)
├── server/                     # Node.js + Express REST API server (port 5000)
│   ├── api/                    # Centralized API route definitions (/api/*)
│   ├── db/                     # Supabase / PostgreSQL client & SQL migrations
│   ├── middleware/             # CSRF protection & error handler
│   ├── services/               # File storage, DOCX->PDF converter, verification queue,
│   │                           # marks reconciliation, notifications & Python forensics bridge
│   └── uploads/                # Uploaded originals, converted PDFs & temp files (gitignored)
├── Teacher Scan/               # Python FastAPI & CLI document forensics engine (port 8000)
│   ├── app.py                  # OOXML & PDF deep metadata inspector + edit prediction engine
│   ├── index.html              # Standalone Teacher Scan web UI (served at http://127.0.0.1:8000)
│   ├── requirements.txt        # Pinned Python dependencies
│   └── .venv/                  # Local Python virtual environment (gitignored)
├── docs/                       # System architecture, security threat model, runbooks & ADRs
└── scripts/                    # Deployment helpers (Vercel build output preparation)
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
npm run dev:server

# Frontend React app (port 5173)
npm run dev:frontend

# Teacher Scan Python forensics server (port 8000)
npm run dev:scan
```

### 3. Production Mode Locally

Build the frontend into a local Node SSR production server and start all three tiers (`NODE_ENV=production`):

```powershell
npm run build:local
npm start
```

Or run each production service individually:

```powershell
npm run start:server     # Express API (NODE_ENV=production, port 5000)
npm run start:frontend   # Built Nitro Node SSR frontend (port 5173)
npm run start:scan       # Teacher Scan FastAPI + Uvicorn (port 8000)
```

### 4. Testing, Linting & Cloud Production Build

```powershell
# Run backend Vitest suite
npm test

# Lint entire workspace
npm run lint

# Typecheck server and frontend
npm --prefix server run typecheck
npm --prefix frontend run typecheck

# Production build (Vite + Nitro + Vercel output prep)
npm run build
```

---

## Demo Accounts

Quick-fill buttons are available on `/auth`:

| Role        | Name              | Email                             | Password       |
| :---------- | :---------------- | :-------------------------------- | :------------- |
| **Teacher** | Dr. Eleanor Vance | `e.vance@university.edu`          | `Faculty@2026` |
| **Student** | Alexander Wright  | `a.wright@student.university.edu` | `Password@123` |

---

## Tech Stack

- **Frontend**: React 19, TypeScript, TanStack Start & Router, Tailwind CSS v4, Radix UI / Shadcn, Lucide Icons
- **Backend & Server**: Node.js, Express 5, TypeScript, Zod, Centralized RBAC (`can()`), Supabase PostgreSQL + JSON Store
- **Forensics Engine (`Teacher Scan`)**: Python 3, FastAPI, Uvicorn, `pypdf`, Pillow, PyMuPDF
- **Testing**: Vitest, Supertest/E2E HTTP verification

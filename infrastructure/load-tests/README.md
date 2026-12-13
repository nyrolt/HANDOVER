# Handover — Staging Load Testing & Performance Validation

## Safety Guardrails

- **Staging / Local Only:** Both `handover-staging.k6.js` and `run-staging-benchmark.ts` explicitly abort if targeted at a non-staging host. Never execute load tests against production infrastructure.
- **Synthetic Data Only:** Tests create isolated synthetic institution/user/section/assignment/submission fixtures and clean up every DB row and temporary file in `finally`. Real student records and existing `uploads/` files are never touched.

## Latency & Error Thresholds

Handover distinguishes ordinary CRUD/JSON API operations from inherently expensive file-processing / Python forensics operations:

| Workload Class                                                                                                                                                             |  Target p95 |  Target p99 | Acceptable Error Rate | Notes                                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------: | ----------: | --------------------: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Ordinary API Endpoints** (`/auth/me`, `/auth/sessions`, `/teacher/dashboard`, `/sections`, `/students`, `/marks`, `/assignments`, `/submissions` list, `/notifications`) |  `< 350 ms` |  `< 800 ms` |              `< 1.0%` | Target assumes co-located app + database region (single-digit ms DB RTT). Remote cross-continent Supabase RTT adds ~90–160 ms per DB round-trip and is explicitly broken out in benchmark reports. |
| **File Upload & Download** (`POST /api/submissions`, `GET /api/submissions/files/:id/download`)                                                                            | `< 1500 ms` | `< 3000 ms` |              `< 1.0%` | Includes Base64 decoding, magic-byte/ZIP-bomb inspection, SHA-256 hashing, and storage I/O.                                                                                                        |
| **Document Forensics & Queue Processing** (`POST /api/submissions/preflight-scan`, bulk verification)                                                                      | `< 2500 ms` | `< 5000 ms` |              `< 1.0%` | Includes HTTP hop to Python FastAPI forensics engine (`forensics/app.py`) and document metadata/entropy analysis.                                                                                  |

## Running with k6 (Staging)

```bash
ALLOW_STAGING_LOAD_TEST=true \
BASE_URL=http://127.0.0.1:8080 \
ORIGIN=http://localhost:8080 \
TEACHER_EMAIL=staging.teacher@example.edu \
TEACHER_PASSWORD='<staging-password>' \
k6 run infrastructure/load-tests/handover-staging.k6.js
```

## Running the Zero-Dependency Local Multi-Replica Benchmark

When `k6` is not installed locally, run the companion staging benchmark against two local Express replicas behind native NGINX + private Forensics service:

```bash
npm run load:benchmark
```

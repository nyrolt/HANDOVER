# Runbook: Private Supabase Storage Migration (Phase 3)

**Scope:** Verifying private bucket configuration (`handover-submissions`), migrating the single referenced local file with SHA-256 verification, validating cross-tenant authorization, and preserving unverified local uploads until independently audited.

---

## 1. Read-Only Pre-Migration Audit (Verified December 13, 2026)

### A. Supabase Storage Bucket Status

- **Bucket Name:** `handover-submissions`
- **Exists:** **Yes** (`created_at: 2026-12-08T18:54:34.726Z`)
- **Access Mode:** **Private (`public: false`)**
- **Service-Role Access:** **Verified** (`getBucket` & `list` succeeded with zero errors)
- **Current Object Count:** `0` objects
- **Recommended Defense-in-Depth Hardening (Owner Action in Supabase Dashboard):**
  - Currently `file_size_limit: null` and `allowed_mime_types: null`.
  - Set bucket `file_size_limit` = `26214400` (`25 MB`) and `allowed_mime_types` = `application/pdf`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document`, `text/plain`, `image/png`, `image/jpeg`, `image/webp`.

### B. Complete Database Reference & Local `uploads/` Inventory

All `46` local files (`4,682,699` bytes) were audited read-only against every path/file column across all `24` Postgres tables (`assignment_submissions.storage_path`, `submission_files.storage_path`, `marketplace_listings.image_storage_path`, `scanner_documents`):

| Classification                         |    Count | Subdirectory Breakdown                                                          | Action                                                      |
| -------------------------------------- | -------: | ------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| **Referenced in Postgres**             |  **`1`** | `submissions/marketplace/1797051915977_5eb15039463f_maze.png` (`766,062` bytes) | Migrate to `handover-submissions` after explicit approval   |
| **Unreferenced (Orphaned Candidates)** | **`45`** | `submissions/converted` (`42`), `submissions/originals` (`3`)                   | **DO NOT DELETE** until independently verified and archived |
| **Missing Referenced Files**           |  **`0`** | —                                                                               | None                                                        |

**Exact Referenced Record:**

- **Table / Row ID:** `public.marketplace_listings` · `id = mkt_af57f8f5-cb56-407d-81de-445f52d564b7`
- **Current `image_storage_path`:** `C:\Users\indra\Desktop\handover\uploads\submissions\marketplace\1797051915977_5eb15039463f_maze.png`
- **Target Object Key in `handover-submissions`:** `marketplace/1797051915977_5eb15039463f_maze.png`
- **File Size:** `766,062` bytes
- **SHA-256 Checksum:** `36e5ff0ed4c7e0022419ef969cb4dacd23dadc0f90d99cd2623ae0456b6c9049`

---

## 2. Migration Procedure (Execute Only After Explicit Owner Approval)

1. **Archive Local Directory First:** Create a read-only tarball/zip archive of `uploads/` outside the repo and record its SHA-256 checksum. Do **not** delete local files.
2. **Upload Referenced Object to Private Bucket:**
   - Upload `uploads/submissions/marketplace/1797051915977_5eb15039463f_maze.png` to `handover-submissions` at key `marketplace/1797051915977_5eb15039463f_maze.png` with `contentType: "image/png"`.
3. **Download & Checksum Verification:**
   - Re-download `marketplace/1797051915977_5eb15039463f_maze.png` via `SupabaseStorageDriver.readObject()` and confirm:
     - Byte length == `766,062`
     - SHA-256 == `36e5ff0ed4c7e0022419ef969cb4dacd23dadc0f90d99cd2623ae0456b6c9049`
   - Verify unauthenticated public URL access returns HTTP `400`/`404` (private bucket enforcement).
4. **Update Database Path Atomically:**
   ```sql
   BEGIN;
   UPDATE public.marketplace_listings
   SET image_storage_path = 'marketplace/1797051915977_5eb15039463f_maze.png',
       updated_at = NOW()
   WHERE id = 'mkt_af57f8f5-cb56-407d-81de-445f52d564b7'
     AND image_storage_path LIKE '%1797051915977_5eb15039463f_maze.png';
   -- Confirm exactly 1 row updated before COMMIT
   COMMIT;
   ```
5. **Switch Runtime Driver in Production:**
   - Set `STORAGE_DRIVER=supabase`, `SUPABASE_STORAGE_BUCKET=handover-submissions`, and `SUPABASE_STORAGE_TIMEOUT_MS=15000` on all Express API replicas (and ensure `ALLOW_FORENSICS_CLI_FALLBACK` is unset/`false`).
   - Perform rolling restart of API replicas.

---

## 3. Post-Migration Validation Checklist

- [ ] **Marketplace Image Read:** Authenticated student fetches the migrated listing image (`200 OK`, valid PNG bytes matching SHA-256).
- [ ] **Teacher Isolation:** Authenticated teacher attempting to access the marketplace image receives `403 Forbidden`.
- [ ] **Submission Upload / Download / Delete:** Ephemeral staging student uploads a synthetic PDF/TXT submission -> `201 Created`, `storage_path` absent from JSON response -> owning student & section teacher download (`200 OK`) -> cross-section student & cross-tenant teacher receive `403`/`404` -> delete test fixture & confirm object removed from `handover-submissions`.
- [ ] **Read-Only Container FS Check:** Confirm API replica runs cleanly without creating or writing under local `uploads/` (`storage-driver.test.ts` verifies zero `fs.promises.mkdir` calls in `SupabaseStorageDriver`).

---

## 4. Rollback Procedure

If an issue is discovered after switching `STORAGE_DRIVER=supabase`:

1. Restore `image_storage_path` on `mkt_af57f8f5-cb56-407d-81de-445f52d564b7` back to its original local path inside a transaction.
2. Revert `STORAGE_DRIVER=local` on single-instance fallback host and restart.
3. Because all `46` original local files were preserved untouched, zero data is lost.
4. Only after ≥ 14 days of stable production operation under `STORAGE_DRIVER=supabase` and independent owner verification of the `45` unreferenced historical files may local copies be archived and pruned.

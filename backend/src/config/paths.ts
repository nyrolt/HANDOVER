import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Deterministic repository root (backend/src/config/paths.ts -> ../../../).
 */
export const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
export const ROOT_ENV_PATH = path.join(REPO_ROOT, ".env");
export const DEFAULT_UPLOADS_DIR = path.resolve(
  process.env["UPLOAD_DIR"] || path.join(REPO_ROOT, "uploads", "submissions"),
);
export const DEFAULT_TEMP_DIR = path.join(DEFAULT_UPLOADS_DIR, "tmp");
export const FORENSICS_DIR = path.join(REPO_ROOT, "forensics");
export const FORENSICS_SCRIPT_PATH = path.join(FORENSICS_DIR, "app.py");
export const DATABASE_DIR = path.join(REPO_ROOT, "database");

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, "..", "..", ".env");

if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}

export const SUPABASE_URL = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"] || "";
export const SUPABASE_KEY =
  process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["VITE_SUPABASE_ANON_KEY"] || "";
export const DATABASE_URL = process.env["DATABASE_URL"] || "";

// 1. Supabase Client SDK (only initialized when URL and key are configured)
export const supabase =
  SUPABASE_URL && SUPABASE_KEY
    ? createClient(SUPABASE_URL, SUPABASE_KEY)
    : (null as unknown as ReturnType<typeof createClient>);

// 2. Direct PostgreSQL Client (for server queries with SSL)
export const sql = DATABASE_URL
  ? postgres(DATABASE_URL, {
      ssl: "require",
      max: 10,
      idle_timeout: 20,
      connect_timeout: 10,
    })
  : ((() =>
      Promise.reject(new Error("DATABASE_URL is not configured in .env"))) as unknown as ReturnType<
      typeof postgres
    >);

export default { supabase, sql };

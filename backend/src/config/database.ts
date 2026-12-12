import fs from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";
import dotenv from "dotenv";
import { ROOT_ENV_PATH } from "./paths";

if (fs.existsSync(ROOT_ENV_PATH)) {
  dotenv.config({ path: ROOT_ENV_PATH });
}

export const SUPABASE_URL = process.env["SUPABASE_URL"] || process.env["VITE_SUPABASE_URL"] || "";
export const SUPABASE_KEY =
  process.env["SUPABASE_PUBLISHABLE_KEY"] || process.env["VITE_SUPABASE_ANON_KEY"] || "";
export const SUPABASE_SERVICE_ROLE_KEY = process.env["SUPABASE_SERVICE_ROLE_KEY"] || "";
export const DATABASE_URL = process.env["DATABASE_URL"] || "";

const SERVER_CLIENT_OPTIONS = {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
    detectSessionInUrl: false,
  },
};

/**
 * Isolated per-request Supabase auth client using the publishable key so
 * server-side signUp / signInWithPassword calls never leak session state across requests.
 */
export function createSupabaseAuthClient(): SupabaseClient {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    throw new Error("SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY must be configured in .env");
  }
  return createClient(SUPABASE_URL, SUPABASE_KEY, SERVER_CLIENT_OPTIONS);
}

// 1. Supabase Client SDK (publishable/anon, server-safe non-persistent)
export const supabase =
  SUPABASE_URL && SUPABASE_KEY
    ? createSupabaseAuthClient()
    : (null as unknown as ReturnType<typeof createClient>);

// 2. Server-only Admin client using SUPABASE_SERVICE_ROLE_KEY (never exposed to browser)
export const supabaseAdmin =
  SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
    ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SERVER_CLIENT_OPTIONS)
    : (null as unknown as ReturnType<typeof createClient>);

export function getSupabaseAdmin(): SupabaseClient {
  if (!supabaseAdmin) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured in .env");
  }
  return supabaseAdmin;
}

// 3. Direct PostgreSQL Client (for server queries with SSL, bounded pool & statement_timeout)
const parsedPoolMax = Number.parseInt(process.env["DB_POOL_MAX"] || "10", 10);
const dbPoolMax = Number.isFinite(parsedPoolMax) ? Math.min(50, Math.max(2, parsedPoolMax)) : 10;

const parsedStatementTimeout = Number.parseInt(
  process.env["DB_STATEMENT_TIMEOUT_MS"] || "15000",
  10,
);
const dbStatementTimeoutMs = Number.isFinite(parsedStatementTimeout)
  ? Math.min(120_000, Math.max(1_000, parsedStatementTimeout))
  : 15_000;

export const sql = DATABASE_URL
  ? postgres(DATABASE_URL, {
      ssl: "require",
      prepare: false,
      max: dbPoolMax,
      idle_timeout: 20,
      connect_timeout: 10,
      connection: {
        statement_timeout: dbStatementTimeoutMs,
      },
    })
  : ((() =>
      Promise.reject(new Error("DATABASE_URL is not configured in .env"))) as unknown as ReturnType<
      typeof postgres
    >);

export default { supabase, supabaseAdmin, createSupabaseAuthClient, getSupabaseAdmin, sql };

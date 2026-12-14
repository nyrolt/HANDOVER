import fs from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";
import dotenv from "dotenv";
import { ROOT_ENV_PATH } from "./paths";
import { validateDatabaseConnectionPolicy } from "../modules/security/databaseFirewall";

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

// 3. Direct PostgreSQL Client protected by DB Stage 1 Connection Firewall
//    (TLS enforcement, host allowlist, bounded pool, statement_timeout & idle_in_transaction_session_timeout)
const dbConnectionPolicy = DATABASE_URL ? validateDatabaseConnectionPolicy(DATABASE_URL) : null;

export const sql =
  DATABASE_URL && dbConnectionPolicy
    ? postgres(DATABASE_URL, {
        ssl: "require",
        prepare: false,
        max: dbConnectionPolicy.maxPoolSize,
        idle_timeout: 20,
        connect_timeout: 10,
        connection: {
          statement_timeout: dbConnectionPolicy.statementTimeoutMs,
          idle_in_transaction_session_timeout: dbConnectionPolicy.idleInTransactionTimeoutMs,
        },
      })
    : ((() =>
        Promise.reject(
          new Error("DATABASE_URL is not configured in .env"),
        )) as unknown as ReturnType<typeof postgres>);

export default { supabase, supabaseAdmin, createSupabaseAuthClient, getSupabaseAdmin, sql };

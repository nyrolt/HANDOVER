import dotenv from "dotenv";
import { describe, it, expect } from "vitest";
import { ROOT_ENV_PATH } from "../../src/config/paths";
import {
  DATABASE_URL,
  SUPABASE_URL,
  SUPABASE_KEY,
  SUPABASE_SERVICE_ROLE_KEY,
  supabase,
  supabaseAdmin,
  createSupabaseAuthClient,
  getSupabaseAdmin,
  sql,
} from "../../src/config/database";

const ISOLATED_KEYS = [
  "DATABASE_URL",
  "DIRECT_URL",
  "SUPABASE_URL",
  "VITE_SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_PUBLISHABLE_KEY",
  "VITE_SUPABASE_ANON_KEY",
  "STORAGE_DRIVER",
  "SUPABASE_STORAGE_BUCKET",
] as const;

describe("Vitest .env Isolation Guard (setup.ts & database.ts)", () => {
  it("prevents .env values from populating Postgres, Supabase, or Storage env vars when TEST_* vars are unset", () => {
    expect(process.env["VITEST"]).toBe("true");
    expect(process.env["TEST_DATABASE_URL"]).toBeUndefined();
    expect(process.env["TEST_SUPABASE_URL"]).toBeUndefined();
    expect(process.env["TEST_SUPABASE_SERVICE_KEY"]).toBeUndefined();
    expect(process.env["TEST_SUPABASE_ANON_KEY"]).toBeUndefined();
    expect(process.env["TEST_STORAGE_DRIVER"]).toBeUndefined();
    expect(process.env["TEST_SUPABASE_STORAGE_BUCKET"]).toBeUndefined();

    // Even if dotenv.config() is invoked again after setup.ts, keys remain blank because they are already own properties
    dotenv.config({ path: ROOT_ENV_PATH });

    for (const key of ISOLATED_KEYS) {
      expect(Object.prototype.hasOwnProperty.call(process.env, key), `${key} must exist`).toBe(
        true,
      );
      expect(process.env[key], `${key} must stay empty under Vitest`).toBe("");
    }

    expect(DATABASE_URL).toBe("");
    expect(SUPABASE_URL).toBe("");
    expect(SUPABASE_KEY).toBe("");
    expect(SUPABASE_SERVICE_ROLE_KEY).toBe("");
    expect(supabase).toBeNull();
    expect(supabaseAdmin).toBeNull();
  });

  it("fails closed with clear messages on Supabase Auth, Supabase Admin, and SQL clients", async () => {
    expect(() => createSupabaseAuthClient()).toThrow(
      "Set TEST_SUPABASE_URL and TEST_SUPABASE_ANON_KEY to run Supabase Auth tests",
    );
    expect(() => getSupabaseAdmin()).toThrow(
      "Set TEST_SUPABASE_URL and TEST_SUPABASE_SERVICE_KEY to run Supabase Admin tests",
    );
    await expect(sql`SELECT 1`).rejects.toThrow("Set TEST_DATABASE_URL to run DB tests");
  });
});

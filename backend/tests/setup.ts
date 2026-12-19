// Guard Vitest runs against accidentally connecting to .env Postgres, Supabase Auth, or Supabase Storage.
// Runs before backend/src/config/database.ts or dotenv loads .env.
//
// Setting keys to "" (rather than deleting them) ensures
// Object.prototype.hasOwnProperty(process.env, key) === true so dotenv.config()
// will not repopulate them from root .env.
if (process.env["VITEST"] === "true") {
  const assignOrBlank = (targetKeys: readonly string[], testValue: string | undefined): void => {
    const normalized = testValue?.trim() || "";
    for (const key of targetKeys) {
      process.env[key] = normalized;
    }
  };

  assignOrBlank(["DATABASE_URL", "DIRECT_URL"], process.env["TEST_DATABASE_URL"]);
  assignOrBlank(["SUPABASE_URL", "VITE_SUPABASE_URL"], process.env["TEST_SUPABASE_URL"]);
  assignOrBlank(["SUPABASE_SERVICE_ROLE_KEY"], process.env["TEST_SUPABASE_SERVICE_KEY"]);
  assignOrBlank(
    ["SUPABASE_PUBLISHABLE_KEY", "VITE_SUPABASE_ANON_KEY"],
    process.env["TEST_SUPABASE_ANON_KEY"],
  );
  assignOrBlank(["STORAGE_DRIVER"], process.env["TEST_STORAGE_DRIVER"]);
  assignOrBlank(["SUPABASE_STORAGE_BUCKET"], process.env["TEST_SUPABASE_STORAGE_BUCKET"]);
}

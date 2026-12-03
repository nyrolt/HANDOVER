import fs from "fs";
import path from "path";
import postgres from "postgres";
import dotenv from "dotenv";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, "..", "..", ".env");

if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}

async function runMigrations() {
  const directUrl = process.env["DIRECT_URL"] || process.env["DATABASE_URL"];
  if (!directUrl) {
    console.error("Missing DIRECT_URL or DATABASE_URL in .env / server/.env");
    process.exit(1);
  }

  console.log("Connecting to Supabase PostgreSQL to run migrations...");
  const sql = postgres(directUrl, { ssl: "require", connect_timeout: 15 });

  try {
    const schemaPath = path.join(__dirname, "schema.sql");
    if (fs.existsSync(schemaPath)) {
      const schemaSql = fs.readFileSync(schemaPath, "utf-8");
      console.log("Applying base schema.sql...");
      await sql.unsafe(schemaSql);
    }

    const migration0002 = fs.readFileSync(
      path.join(__dirname, "migrations", "0002_submissions_verification_reconciliation.sql"),
      "utf-8",
    );
    console.log("Executing migration 0002_submissions_verification_reconciliation.sql...");
    await sql.unsafe(migration0002);
    console.log("SUCCESS: Migrations executed successfully on Supabase!");

    // List all public tables
    const tables = await sql`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' 
      ORDER BY table_name;
    `;
    console.log(
      "All tables in Supabase public schema:",
      tables.map((t) => t.table_name),
    );

    await sql.end();
    process.exit(0);
  } catch (err) {
    console.error("Migration failed:", err);
    await sql.end();
    process.exit(1);
  }
}

runMigrations();

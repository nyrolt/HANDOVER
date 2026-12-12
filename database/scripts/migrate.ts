import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, "..", "..", ".env");

if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}

function isForwardMigration(filename: string): boolean {
  const lower = filename.toLowerCase();
  return lower.endsWith(".sql") && !lower.includes("rollback");
}

function hasExplicitTransaction(sqlText: string): boolean {
  return /(?:^|\n)\s*BEGIN\s*;/i.test(sqlText) && /(?:^|\n)\s*COMMIT\s*;/i.test(sqlText);
}

async function runMigrations() {
  const directUrl = process.env["DIRECT_URL"] || process.env["DATABASE_URL"];
  if (!directUrl) {
    console.error("Missing DIRECT_URL or DATABASE_URL in .env");
    process.exit(1);
  }

  console.log("Connecting to PostgreSQL to run tracked migrations...");
  const sql = postgres(directUrl, { ssl: "require", connect_timeout: 15, max: 1 });

  try {
    await sql`
      CREATE TABLE IF NOT EXISTS public.schema_migrations (
        filename TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;

    const appliedRows = await sql<Array<{ filename: string }>>`
      SELECT filename FROM public.schema_migrations
    `;
    const applied = new Set(appliedRows.map((r) => r.filename));

    // 1. Base schema (tracked as 0001_base_schema.sql)
    const baseMigrationKey = "0001_base_schema.sql";
    const schemaPath = path.resolve(__dirname, "..", "schemas", "schema.sql");
    if (!applied.has(baseMigrationKey) && fs.existsSync(schemaPath)) {
      console.log(`Applying ${baseMigrationKey} from schema.sql...`);
      await sql.unsafe(fs.readFileSync(schemaPath, "utf-8"));
      await sql`
        INSERT INTO public.schema_migrations (filename)
        VALUES (${baseMigrationKey})
        ON CONFLICT (filename) DO NOTHING
      `;
      applied.add(baseMigrationKey);
    }

    // 2. Forward migrations in numeric/lexicographical order
    const migrationsDir = path.resolve(__dirname, "..", "migrations");
    if (fs.existsSync(migrationsDir)) {
      const files = fs
        .readdirSync(migrationsDir)
        .filter(isForwardMigration)
        .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));

      for (const file of files) {
        if (applied.has(file)) {
          console.log(`Skipping already applied migration: ${file}`);
          continue;
        }
        const fullPath = path.join(migrationsDir, file);
        const content = fs.readFileSync(fullPath, "utf-8");
        console.log(`Executing migration: ${file}...`);
        if (hasExplicitTransaction(content)) {
          await sql.unsafe(content);
          await sql`
            INSERT INTO public.schema_migrations (filename)
            VALUES (${file})
            ON CONFLICT (filename) DO NOTHING
          `;
        } else {
          await sql.begin(async (tx) => {
            const q = tx as unknown as typeof sql;
            await q.unsafe(content);
            await q`
              INSERT INTO public.schema_migrations (filename)
              VALUES (${file})
              ON CONFLICT (filename) DO NOTHING
            `;
          });
        }
        applied.add(file);
      }
    }

    const tables = await sql<Array<{ table_name: string }>>`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
      ORDER BY table_name
    `;
    console.log(
      `SUCCESS: ${applied.size} migration(s) recorded. Public tables (${tables.length}):`,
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

void runMigrations();

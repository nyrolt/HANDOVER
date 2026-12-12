import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";

const migrationsDir = path.resolve(import.meta.dirname, "../../../database/migrations");

describe("P2-1 Database Migration & Rollback Integrity (DB-Independent)", () => {
  it("provides a matching rollback script for every forward SQL migration (0002-0012)", () => {
    const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql"));
    const forwardMigrations = files.filter((f) => !f.includes("rollback"));
    expect(forwardMigrations.length).toBeGreaterThanOrEqual(11);

    for (const fwd of forwardMigrations) {
      const base = fwd.replace(/\.sql$/, "");
      const hasDotRollback = files.includes(`${base}.rollback.sql`);
      const hasUnderscoreRollback = files.includes(`${base}_rollback.sql`);
      expect(hasDotRollback || hasUnderscoreRollback, `Missing rollback SQL file for ${fwd}`).toBe(
        true,
      );
    }
  });

  it("ensures migration 0012 and its rollback drop every index and constraint symmetrically", () => {
    const fwdSql = fs.readFileSync(
      path.join(migrationsDir, "0012_performance_indexes_and_fk.sql"),
      "utf8",
    );
    const rbkSql = fs.readFileSync(
      path.join(migrationsDir, "0012_performance_indexes_and_fk.rollback.sql"),
      "utf8",
    );

    const createdIndexes = Array.from(
      fwdSql.matchAll(/CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+([a-z0-9_]+)/gi),
      (m) => m[1]!,
    );
    expect(createdIndexes.length).toBe(8);
    for (const idx of createdIndexes) {
      expect(rbkSql).toContain(`DROP INDEX IF EXISTS public.${idx};`);
    }
    expect(fwdSql).toContain("ADD CONSTRAINT sections_teacher_id_fkey");
    expect(rbkSql).toContain("DROP CONSTRAINT IF EXISTS sections_teacher_id_fkey;");
  });
});

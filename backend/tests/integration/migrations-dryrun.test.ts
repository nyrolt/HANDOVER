import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { sql } from "../../src/config/database.js";

const migrationsDir = path.resolve(import.meta.dirname, "../../../database/migrations");

describe("P2-1 Migration 0012 Isolated Transaction Dry-Run", () => {
  it("applies and rolls back 0012 cleanly inside a rolled-back transaction without persisting DDL", async () => {
    const fwdSql = fs.readFileSync(
      path.join(migrationsDir, "0012_performance_indexes_and_fk.sql"),
      "utf8",
    );
    const rbkSql = fs.readFileSync(
      path.join(migrationsDir, "0012_performance_indexes_and_fk.rollback.sql"),
      "utf8",
    );

    let indexesCreated = 0;
    let fkCreated = false;
    let indexesRemainingAfterRollback = -1;
    let fkRemovedAfterRollback = false;

    try {
      await sql.begin(async (tx) => {
        await tx.unsafe(fwdSql);

        const createdIndexes = await tx`
          SELECT indexname FROM pg_indexes
          WHERE schemaname = 'public' AND indexname IN (
            'idx_verification_results_sub_created',
            'idx_users_lower_email',
            'idx_students_lower_email',
            'idx_activity_logs_inst_actor_ts',
            'idx_reconciliation_alerts_inst_stu_status',
            'idx_students_project_group_active',
            'idx_verification_jobs_claim',
            'idx_verification_jobs_stale'
          )
        `;
        indexesCreated = createdIndexes.length;

        const fkRows = await tx`
          SELECT conname FROM pg_constraint
          WHERE conname = 'sections_teacher_id_fkey'
            AND conrelid = 'public.sections'::regclass
        `;
        fkCreated = fkRows.length === 1;

        await tx.unsafe(rbkSql);

        const remainingIndexes = await tx`
          SELECT indexname FROM pg_indexes
          WHERE schemaname = 'public' AND indexname IN (
            'idx_verification_results_sub_created',
            'idx_users_lower_email',
            'idx_students_lower_email',
            'idx_activity_logs_inst_actor_ts',
            'idx_reconciliation_alerts_inst_stu_status',
            'idx_students_project_group_active',
            'idx_verification_jobs_claim',
            'idx_verification_jobs_stale'
          )
        `;
        indexesRemainingAfterRollback = remainingIndexes.length;

        const fkAfterRbk = await tx`
          SELECT conname FROM pg_constraint
          WHERE conname = 'sections_teacher_id_fkey'
            AND conrelid = 'public.sections'::regclass
        `;
        fkRemovedAfterRollback = fkAfterRbk.length === 0;

        throw new Error("INTENTIONAL_DRY_RUN_ROLLBACK");
      });
    } catch (err: unknown) {
      if (!(err instanceof Error) || err.message !== "INTENTIONAL_DRY_RUN_ROLLBACK") {
        throw err;
      }
    }

    expect(indexesCreated).toBe(8);
    expect(fkCreated).toBe(true);
    expect(indexesRemainingAfterRollback).toBe(0);
    expect(fkRemovedAfterRollback).toBe(true);
  });
});

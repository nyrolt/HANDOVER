import { describe, it, expect, vi, beforeEach } from "vitest";
import type { User } from "@handover/shared";

const INST_A = "inst-alpha";
const INST_B = "inst-beta";

const teacherA1: User = {
  id: "usr_tea_a1",
  institutionId: INST_A,
  email: "owner@a.edu",
  name: "Owner Teacher",
  role: "teacher",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const teacherA2: User = {
  id: "usr_tea_a2",
  institutionId: INST_A,
  email: "other@a.edu",
  name: "Other Teacher Same Inst",
  role: "teacher",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const teacherB: User = {
  id: "usr_tea_b1",
  institutionId: INST_B,
  email: "teacher@b.edu",
  name: "Teacher Other Inst",
  role: "teacher",
  createdAt: "2026-01-01T00:00:00.000Z",
};

interface QueryRecord {
  query: string;
  values: unknown[];
}

const recordedQueries: QueryRecord[] = [];

const studentRowA = {
  id: "stud_a_1",
  user_id: "usr_stu_a1",
  institution_id: INST_A,
  section_id: "sec_a_1",
  name: "Alice A",
  roll_number: "A01",
  email: "alice@a.edu",
  project_group_id: null,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
  deleted_at: null,
};

const sectionRowA = {
  id: "sec_a_1",
  institution_id: INST_A,
  section_name: "CSE-A",
  course_name: "CS",
  academic_year: "2026-2027",
  teacher_id: teacherA1.id,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
  deleted_at: null,
};

const marksRowA = {
  id: "mark_a_1",
  institution_id: INST_A,
  section_id: "sec_a_1",
  student_id: "stud_a_1",
  internal_marks: "10",
  lab_record_marks: "0",
  practical_marks: "0",
  project_marks: "0",
  assignment_marks: "0",
  total: "10",
  max_total: "80",
  updated_by: teacherA1.id,
  updated_at: "2026-01-01T00:00:00.000Z",
  deleted_at: null,
};

function flattenSqlTemplate(
  strings: TemplateStringsArray,
  values: unknown[],
): { query: string; values: unknown[] } {
  let query = "";
  const flatValues: unknown[] = [];
  for (let i = 0; i < strings.length; i++) {
    query += strings[i];
    if (i < values.length) {
      const val = values[i];
      if (val && typeof val === "object" && "__sqlFragment" in val) {
        const frag = val as { __sqlFragment: true; query: string; values: unknown[] };
        query += frag.query;
        flatValues.push(...frag.values);
      } else {
        query += "?";
        flatValues.push(val);
      }
    }
  }
  return { query: query.replace(/\s+/g, " ").trim(), values: flatValues };
}

vi.mock("../../src/config/database", () => {
  const executeQuery = async (query: string, values: unknown[]) => {
    recordedQueries.push({ query, values });

    // 1. Students lookup in upsertMarksTx (single)
    if (
      /FROM public\.students st JOIN public\.sections sec/i.test(query) &&
      /LIMIT 1/i.test(query)
    ) {
      const studentId = String(values[0] ?? "");
      const scopesInst = /st\.institution_id\s*=\s*\?/i.test(query);
      const instId = scopesInst ? String(values[1] ?? "") : null;
      if (studentId === studentRowA.id && (!scopesInst || instId === INST_A)) {
        return [studentRowA];
      }
      return [];
    }

    // 2. Students lookup in bulkUpdateMarks (ANY)
    if (
      /FROM public\.students st JOIN public\.sections sec/i.test(query) &&
      /st\.id\s*=\s*ANY/i.test(query)
    ) {
      const ids = (values[0] as string[]) || [];
      const scopesInst = /st\.institution_id\s*=\s*\?/i.test(query);
      const instId = scopesInst ? String(values[1] ?? "") : null;
      if (ids.includes(studentRowA.id) && (!scopesInst || instId === INST_A)) {
        return [studentRowA];
      }
      return [];
    }

    // 3. assertSectionAccess
    if (/FROM public\.sections WHERE id = \?/i.test(query)) {
      const secId = String(values[0] ?? "");
      return secId === sectionRowA.id ? [sectionRowA] : [];
    }

    // 4. Existing marks lookup
    if (/FROM public\.marks WHERE/i.test(query)) {
      return [marksRowA];
    }

    // 5. Marks upsert
    if (/INSERT INTO public\.marks/i.test(query)) {
      return [{ ...marksRowA, internal_marks: "15", total: "15" }];
    }

    // 6. Reconciliation verifiedSubs lookup
    if (/FROM public\.assignment_submissions s JOIN public\.sections sec/i.test(query)) {
      const secId = String(values[0] ?? "");
      const instId = values.find((v) => v === INST_A || v === INST_B);
      if (secId === "sec_a_1" && instId === INST_A) {
        const oldDate = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString();
        return [
          {
            submission_id: "sub_graded_1",
            institution_id: INST_A,
            section_id: "sec_a_1",
            assignment_id: "asg_a_1",
            student_id: "stud_a_1",
            student_name: "Alice A",
            graded_marks: 18,
            created_at: oldDate,
            section_teacher_id: teacherA1.id,
            student_user_id: "usr_stu_a1",
            marks_record_id: "mark_a_1",
            internal_marks: 10,
            lab_record_marks: 0,
            practical_marks: 0,
            project_marks: 0,
            assignment_marks: 0,
          },
          {
            submission_id: "sub_missing_1",
            institution_id: INST_A,
            section_id: "sec_a_1",
            assignment_id: "asg_a_2",
            student_id: "stud_a_1",
            student_name: "Alice A",
            graded_marks: null,
            created_at: oldDate,
            section_teacher_id: teacherA1.id,
            student_user_id: "usr_stu_a1",
            marks_record_id: null,
            internal_marks: 0,
            lab_record_marks: 0,
            practical_marks: 0,
            project_marks: 0,
            assignment_marks: 0,
          },
        ];
      }
      return [];
    }

    // 7. Reconciliation existing alerts SELECT
    if (/FROM public\.marks_reconciliation_alerts a/i.test(query)) {
      return [
        {
          id: "rec_a_1",
          institution_id: INST_A,
          section_id: "sec_a_1",
          assignment_id: "asg_a_2",
          student_id: "stud_a_1",
          submission_id: "sub_missing_1",
          status: "ACTIVE",
          days_pending: 3,
          reminder_count: 0,
          last_reminded_at: null,
          resolved_at: null,
          resolved_by: null,
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T00:00:00.000Z",
          student_name: "Alice A",
          roll_number: "A01",
          assignment_title: "Lab 2",
        },
      ];
    }

    return [];
  };

  const makeSqlTag = () => {
    const tag = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const flattened = flattenSqlTemplate(strings, values);
      // Detect fragment calls (e.g. `AND s.institution_id = ...` or empty fragment ``)
      const trimmed = flattened.query.trim();
      if (trimmed === "" || /^(AND|OR)\b/i.test(trimmed)) {
        return { __sqlFragment: true, ...flattened };
      }
      return executeQuery(flattened.query, flattened.values);
    };
    (tag as unknown as { begin: <T>(fn: (tx: typeof tag) => Promise<T>) => Promise<T> }).begin =
      async (fn) => fn(tag);
    return tag;
  };

  return {
    sql: makeSqlTag(),
    createSupabaseAuthClient: vi.fn(),
    getSupabaseAdmin: vi.fn(),
    supabase: null,
    supabaseAdmin: null,
  };
});

import { db } from "../../src/modules/academic/db";
import { MarksReconciliationService } from "../../src/jobs/reconciliation.job";

describe("Marks & Reconciliation SQL institution_id/section_id scoping", () => {
  beforeEach(() => {
    recordedQueries.length = 0;
  });

  describe("db.updateStudentMarks (PUT /api/marks/update)", () => {
    it("scopes student and marks queries by institution_id and rejects cross-institution teacher with 404", async () => {
      await expect(
        db.updateStudentMarks("stud_a_1", { internalMarks: 15 }, teacherB),
      ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });

      const stuQuery = recordedQueries.find((q) => /FROM public\.students st/i.test(q.query));
      expect(stuQuery?.query).toMatch(/st\.institution_id\s*=\s*\?/i);
      expect(stuQuery?.query).toMatch(/sec\.institution_id\s*=\s*\?/i);
    });

    it("preserves 403 for non-owning teacher in same institution and allows owning teacher", async () => {
      await expect(
        db.updateStudentMarks("stud_a_1", { internalMarks: 15 }, teacherA2),
      ).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });

      recordedQueries.length = 0;
      const updated = await db.updateStudentMarks("stud_a_1", { internalMarks: 15 }, teacherA1);
      expect(updated.studentId).toBe("stud_a_1");

      const marksLookup = recordedQueries.find((q) => /FROM public\.marks WHERE/i.test(q.query));
      expect(marksLookup?.query).toMatch(/institution_id\s*=\s*\?/i);
      expect(marksLookup?.query).not.toMatch(/section_id\s*=\s*\?/i);
    });
  });

  describe("db.bulkUpdateMarks (POST /api/marks/bulk)", () => {
    it("scopes bulk student and marks queries by institution_id and rejects cross-institution teacher with 404", async () => {
      await expect(
        db.bulkUpdateMarks([{ studentId: "stud_a_1", marks: { internalMarks: 15 } }], teacherB),
      ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });

      const stuQuery = recordedQueries.find((q) => /FROM public\.students st/i.test(q.query));
      expect(stuQuery?.query).toMatch(/st\.institution_id\s*=\s*\?/i);
      expect(stuQuery?.query).toMatch(/sec\.institution_id\s*=\s*\?/i);
    });

    it("allows owning teacher in same institution and scopes marks lookup by institution_id", async () => {
      const results = await db.bulkUpdateMarks(
        [{ studentId: "stud_a_1", marks: { internalMarks: 15 } }],
        teacherA1,
      );
      expect(results).toHaveLength(1);

      const marksLookup = recordedQueries.find((q) => /FROM public\.marks WHERE/i.test(q.query));
      expect(marksLookup?.query).toMatch(/institution_id\s*=\s*\?/i);
    });
  });

  describe("MarksReconciliationService.runReconciliation", () => {
    it("returns empty summary for cross-institution run and scopes all alert queries by institution_id and section_id", async () => {
      const crossSummary = await MarksReconciliationService.runReconciliation(
        "sec_a_1",
        undefined,
        2,
        INST_B,
      );
      expect(crossSummary.totalVerified).toBe(0);
      expect(crossSummary.alerts).toEqual([]);

      recordedQueries.length = 0;
      const summary = await MarksReconciliationService.runReconciliation(
        "sec_a_1",
        undefined,
        2,
        INST_A,
      );
      expect(summary.totalVerified).toBe(2);
      expect(summary.totalWithMarks).toBe(1);
      expect(summary.totalMissingMarks).toBe(1);

      const alertQueries = recordedQueries.filter((q) =>
        /public\.marks_reconciliation_alerts a/i.test(q.query),
      );
      expect(alertQueries).toHaveLength(3);
      for (const aq of alertQueries) {
        expect(aq.query).toMatch(/a\.section_id\s*=\s*\?/i);
        expect(aq.query).toMatch(/a\.institution_id\s*=\s*\?/i);
      }
    });
  });
});

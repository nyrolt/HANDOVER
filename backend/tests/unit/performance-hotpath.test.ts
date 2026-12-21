import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Student, User } from "@handover/shared";

const sqlCalls: Array<{ query: string; values: unknown[] }> = [];
let mockSqlHandler: (query: string, values: unknown[]) => unknown[] = () => [];

vi.mock("../../src/config/database", () => {
  const sqlFn = Object.assign(
    async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const query = strings.join("?").replace(/\s+/g, " ").trim();
      sqlCalls.push({ query, values });
      return mockSqlHandler(query, values);
    },
    {
      begin: async <T>(fn: (tx: unknown) => Promise<T>) => fn(sqlFn),
    },
  );
  return {
    sql: sqlFn,
    createSupabaseAuthClient: vi.fn(),
    getSupabaseAdmin: vi.fn(),
    supabase: null,
    supabaseAdmin: null,
  };
});

import { authService } from "../../src/modules/auth/auth.service.js";
import { PersistentRateLimiter } from "../../src/modules/security/persistentRateLimiter.js";
import { db } from "../../src/modules/academic/db.js";
import { workspaceController } from "../../src/modules/workspace/workspace.controller.js";
import type {
  ControllerRequest,
  ControllerResponse,
} from "../../src/modules/auth/auth.controller.js";

const studentUser: User = {
  id: "usr_student_1",
  institutionId: "inst_1",
  email: "student@college.edu",
  name: "Student One",
  role: "student",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const studentProfile: Student = {
  id: "stud_11111111",
  userId: "usr_student_1",
  institutionId: "inst_1",
  sectionId: "sec_11111111",
  name: "Student One",
  rollNumber: "CS101",
  email: "student@college.edu",
  createdAt: "2026-01-01T00:00:00.000Z",
};

beforeEach(() => {
  sqlCalls.length = 0;
  mockSqlHandler = () => [];
});

describe("Backend hot-path performance optimizations", () => {
  it("verifySession loads session, user, blacklist, and student profile in a single SQL query", async () => {
    const futureIso = new Date(Date.now() + 60_000).toISOString();
    mockSqlHandler = (query) => {
      if (/FROM public\.user_sessions s/i.test(query)) {
        return [
          {
            session_id: "sess_1",
            expires_at: futureIso,
            revoked_at: null,
            is_blacklisted: false,
            id: studentUser.id,
            institution_id: studentUser.institutionId,
            email: studentUser.email,
            name: studentUser.name,
            role: "student",
            department: null,
            auth_user_id: "00000000-0000-0000-0000-000000000001",
            email_verified_at: "2026-01-01T00:00:00.000Z",
            created_at: "2026-01-01T00:00:00.000Z",
            updated_at: null,
            deleted_at: null,
            st_id: studentProfile.id,
            st_user_id: studentUser.id,
            st_name: studentProfile.name,
            st_email: studentProfile.email,
            st_roll_number: studentProfile.rollNumber,
            st_section_id: studentProfile.sectionId,
            st_institution_id: studentProfile.institutionId,
            st_project_group_id: null,
            st_created_at: studentProfile.createdAt,
            st_updated_at: null,
            st_deleted_at: null,
          },
        ];
      }
      return [];
    };

    const verified = await authService.verifySession("a".repeat(40));
    expect(verified?.sessionId).toBe("sess_1");
    expect(verified?.user.id).toBe(studentUser.id);
    expect(verified?.studentProfile?.id).toBe(studentProfile.id);
    expect(verified?.studentProfile?.sectionId).toBe(studentProfile.sectionId);
    expect(sqlCalls).toHaveLength(1);
    expect(sqlCalls[0]?.query).toMatch(/LEFT JOIN LATERAL/i);
  });

  it("PersistentRateLimiter.peekMany evaluates multiple lockout keys in a single SQL query", async () => {
    const limiterA = new PersistentRateLimiter(5, 900);
    const limiterB = new PersistentRateLimiter(25, 900);
    const futureIso = new Date(Date.now() + 120_000).toISOString();

    mockSqlHandler = () => [{ bucket_key: "key:a", hit_count: 5, expires_at: futureIso }];

    const [resA, resB] = await PersistentRateLimiter.peekMany([
      { key: "key:a", limiter: limiterA },
      { key: "key:b", limiter: limiterB },
    ]);

    expect(sqlCalls).toHaveLength(1);
    expect(resA?.allowed).toBe(false);
    expect(resA?.remaining).toBe(0);
    expect(resB?.allowed).toBe(true);
    expect(resB?.remaining).toBe(25);
  });

  it("getStudentDashboardBundle reuses preloadedStudent and runs a single SQL round-trip", async () => {
    mockSqlHandler = () => [
      {
        section_row: {
          id: studentProfile.sectionId,
          institution_id: studentProfile.institutionId,
          section_name: "CSE-B",
          course_name: "CSE",
          academic_year: "2026",
          teacher_id: "usr_teacher_1",
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: null,
          deleted_at: null,
        },
        marks_row: {
          id: "mark_1",
          institution_id: studentProfile.institutionId,
          section_id: studentProfile.sectionId,
          student_id: studentProfile.id,
          internal_marks: 18,
          lab_record_marks: 18,
          practical_marks: 15,
          project_marks: 17,
          assignment_marks: 0,
          total: 68,
          max_total: 80,
          updated_by: "usr_teacher_1",
          updated_at: "2026-01-02T00:00:00.000Z",
          deleted_at: null,
        },
        groups_json: [],
        requests_json: [],
        assignments_json: [],
        announcements_json: [],
      },
    ];

    const bundle = await db.getStudentDashboardBundle(studentUser, studentProfile);
    expect(sqlCalls).toHaveLength(1);
    expect(bundle?.section?.sectionName).toBe("CSE-B");
    expect(bundle?.marks?.total).toBe(68);
  });

  it("workspaceController returns 503 with migration hint on Postgres 42P01 missing relation error", async () => {
    mockSqlHandler = (query) => {
      if (/FROM public\.workspace_projects/i.test(query)) {
        const err = new Error('relation "public.workspace_projects" does not exist') as Error & {
          code?: string;
        };
        err.code = "42P01";
        throw err;
      }
      return [];
    };

    const state: { statusCode: number; body: unknown } = { statusCode: 200, body: undefined };
    const res: ControllerResponse = {
      status(code: number) {
        state.statusCode = code;
        return res;
      },
      json(payload: unknown) {
        state.body = payload;
      },
    };

    await workspaceController.listProjects(
      { user: studentUser, query: {}, body: {} } as ControllerRequest,
      res,
    );

    expect(state.statusCode).toBe(503);
    expect((state.body as { error?: string }).error).toMatch(/db:migrate/i);
  });
});

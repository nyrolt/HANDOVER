import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { User } from "@handover/shared";
import type { ControllerRequest, ControllerResponse } from "../../src/modules/auth/auth.controller";

interface MockSubmissionRow {
  id: string;
  institution_id: string;
  section_id: string;
  assignment_id: string;
  student_id: string;
  student_name: string;
  roll_number: string;
  status: string;
  verification_status: string;
  teacher_review_status: string;
  teacher_review_notes: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  graded_marks: number | null;
  graded_at: string | null;
  graded_by: string | null;
  submission_version: number;
  is_latest: boolean;
  converted_from_format: string | null;
  original_filename: string;
  file_mime_type: string;
  file_size: number;
  checksum_sha256: string;
  storage_path: string;
  stored_filename: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  section_teacher_id: string;
}

interface MockFileRow {
  id: string;
  submission_id: string;
  institution_id: string;
  section_id: string;
  student_id: string;
  section_teacher_id: string;
  storage_path: string;
  file_mime_type: string;
  original_filename: string;
}

const INST_A = "inst-alpha";
const INST_B = "inst-beta";

const mockSubmissions: MockSubmissionRow[] = [
  {
    id: "sub_inst_a_1",
    institution_id: INST_A,
    section_id: "sec_a_1",
    assignment_id: "asg_a_1",
    student_id: "stu_a_1",
    student_name: "Alice A",
    roll_number: "A01",
    status: "Submitted",
    verification_status: "Passed",
    teacher_review_status: "Pending",
    teacher_review_notes: null,
    reviewed_by: null,
    reviewed_at: null,
    graded_marks: null,
    graded_at: null,
    graded_by: null,
    submission_version: 1,
    is_latest: true,
    converted_from_format: null,
    original_filename: "lab1.pdf",
    file_mime_type: "application/pdf",
    file_size: 128,
    checksum_sha256: "abc123",
    storage_path: "inst-alpha/lab1.pdf",
    stored_filename: "lab1.pdf",
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    deleted_at: null,
    section_teacher_id: "tea_a_1",
  },
];

const mockFiles: MockFileRow[] = [
  {
    id: "file_inst_a_1",
    submission_id: "sub_inst_a_1",
    institution_id: INST_A,
    section_id: "sec_a_1",
    student_id: "stu_a_1",
    section_teacher_id: "tea_a_1",
    storage_path: "inst-alpha/lab1.pdf",
    file_mime_type: "application/pdf",
    original_filename: "lab1.pdf",
  },
];

const sqlQueries: Array<{ query: string; values: unknown[] }> = [];

vi.mock("../../src/config/database", () => {
  const sqlMock = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("?").replace(/\s+/g, " ").trim();
    sqlQueries.push({ query, values });

    if (/FROM public\.assignment_submissions s/i.test(query)) {
      const subId = String(values[0] ?? "");
      const scopesInstitution = /s\.institution_id\s*=\s*\?/i.test(query);
      const instId = scopesInstitution ? String(values[1] ?? "") : null;
      const match = mockSubmissions.find(
        (s) => s.id === subId && (!scopesInstitution || s.institution_id === instId),
      );
      return match ? [match] : [];
    }

    if (/FROM public\.submission_files f/i.test(query)) {
      const fileId = String(values[0] ?? "");
      const scopesInstitution = /s\.institution_id\s*=\s*\?/i.test(query);
      const instId = scopesInstitution ? String(values[1] ?? "") : null;
      const match = mockFiles.find(
        (f) => f.id === fileId && (!scopesInstitution || f.institution_id === instId),
      );
      return match ? [match] : [];
    }

    if (/FROM public\.submission_files\s+WHERE submission_id/i.test(query)) {
      return [];
    }

    if (/FROM public\.verification_results/i.test(query)) {
      return [];
    }

    return [];
  });

  return {
    sql: sqlMock,
    createSupabaseAuthClient: vi.fn(),
    getSupabaseAdmin: vi.fn(),
    supabase: null,
    supabaseAdmin: null,
  };
});

import { submissionController } from "../../src/modules/submissions/submission.controller";
import { db } from "../../src/modules/academic/db";
import { FileStorageService } from "../../src/integrations/fileStorage.service";

const studentA1: User = {
  id: "usr_stu_a_1",
  institutionId: INST_A,
  email: "alice@a.edu",
  name: "Alice A",
  role: "student",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const studentA2: User = {
  id: "usr_stu_a_2",
  institutionId: INST_A,
  email: "bob@a.edu",
  name: "Bob A",
  role: "student",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const teacherA1: User = {
  id: "tea_a_1",
  institutionId: INST_A,
  email: "owner@a.edu",
  name: "Owner Teacher",
  role: "teacher",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const teacherA2: User = {
  id: "tea_a_2",
  institutionId: INST_A,
  email: "other@a.edu",
  name: "Other Teacher Same Inst",
  role: "teacher",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const teacherB: User = {
  id: "tea_b_1",
  institutionId: INST_B,
  email: "teacher@b.edu",
  name: "Teacher Other Inst",
  role: "teacher",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const studentB: User = {
  id: "usr_stu_b_1",
  institutionId: INST_B,
  email: "student@b.edu",
  name: "Student Other Inst",
  role: "student",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const adminB: User = {
  id: "adm_b_1",
  institutionId: INST_B,
  email: "admin@b.edu",
  name: "Admin Other Inst",
  role: "admin",
  createdAt: "2026-01-01T00:00:00.000Z",
};

function createMockRes() {
  const headers: Record<string, string> = {};
  const state: { statusCode: number; body: unknown; sentBuffer: Buffer | null } = {
    statusCode: 200,
    body: null,
    sentBuffer: null,
  };
  const res = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(data: unknown) {
      state.body = data;
      return res;
    },
    send(chunk: Buffer) {
      state.sentBuffer = chunk;
      return res;
    },
  } as unknown as ControllerResponse;
  return { res, state, headers };
}

describe("Submission read & download — SQL institution_id scoping + role checks", () => {
  beforeEach(() => {
    sqlQueries.length = 0;
    vi.spyOn(db, "getActiveStudentForUser").mockImplementation(async (user: User) => {
      if (user.id === studentA1.id) {
        return {
          id: "stu_a_1",
          userId: studentA1.id,
          institutionId: INST_A,
          sectionId: "sec_a_1",
          name: "Alice A",
          rollNumber: "A01",
          email: "alice@a.edu",
          createdAt: "2026-01-01T00:00:00.000Z",
        };
      }
      if (user.id === studentA2.id) {
        return {
          id: "stu_a_2",
          userId: studentA2.id,
          institutionId: INST_A,
          sectionId: "sec_a_1",
          name: "Bob A",
          rollNumber: "A02",
          email: "bob@a.edu",
          createdAt: "2026-01-01T00:00:00.000Z",
        };
      }
      return null;
    });
    vi.spyOn(FileStorageService, "readFile").mockResolvedValue(Buffer.from("%PDF-1.4 test"));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("GET /api/submissions/:id (loadAuthorizedSubmission)", () => {
    it("allows owning student and owning section teacher (200)", async () => {
      const stu = createMockRes();
      await submissionController.getSubmissionDetails(
        { user: studentA1, params: { id: "sub_inst_a_1" }, body: {} } as ControllerRequest,
        stu.res,
      );
      expect(stu.state.statusCode).toBe(200);

      const tea = createMockRes();
      await submissionController.getSubmissionDetails(
        { user: teacherA1, params: { id: "sub_inst_a_1" }, body: {} } as ControllerRequest,
        tea.res,
      );
      expect(tea.state.statusCode).toBe(200);
    });

    it("rejects another student in the same institution with 403", async () => {
      const { res, state } = createMockRes();
      await submissionController.getSubmissionDetails(
        { user: studentA2, params: { id: "sub_inst_a_1" }, body: {} } as ControllerRequest,
        res,
      );
      expect(state.statusCode).toBe(403);
    });

    it("rejects another teacher in the same institution who does not own the section with 403", async () => {
      const { res, state } = createMockRes();
      await submissionController.getSubmissionDetails(
        { user: teacherA2, params: { id: "sub_inst_a_1" }, body: {} } as ControllerRequest,
        res,
      );
      expect(state.statusCode).toBe(403);
    });

    it("rejects cross-institution users with 404 (identical to nonexistent ID) and scopes SQL by institution_id", async () => {
      const guessed = createMockRes();
      await submissionController.getSubmissionDetails(
        {
          user: teacherB,
          params: { id: "sub_guessed_nonexistent" },
          body: {},
        } as ControllerRequest,
        guessed.res,
      );
      expect(guessed.state.statusCode).toBe(404);

      for (const actor of [teacherB, studentB, adminB]) {
        const { res, state } = createMockRes();
        await submissionController.getSubmissionDetails(
          { user: actor, params: { id: "sub_inst_a_1" }, body: {} } as ControllerRequest,
          res,
        );
        expect(state.statusCode).toBe(404);
        expect(state.body).toEqual(guessed.state.body);
      }

      const subLookup = sqlQueries.find((q) =>
        /FROM public\.assignment_submissions s/i.test(q.query),
      );
      expect(subLookup?.query).toMatch(/s\.institution_id\s*=\s*\?/i);
    });
  });

  describe("GET /api/submissions/files/:id/download (downloadFile)", () => {
    it("allows owning student and owning section teacher to download (200)", async () => {
      const stu = createMockRes();
      await submissionController.downloadFile(
        { user: studentA1, params: { id: "file_inst_a_1" }, body: {} } as ControllerRequest,
        stu.res,
      );
      expect(stu.state.statusCode).toBe(200);
      expect(stu.state.sentBuffer?.toString()).toBe("%PDF-1.4 test");

      const tea = createMockRes();
      await submissionController.downloadFile(
        { user: teacherA1, params: { id: "file_inst_a_1" }, body: {} } as ControllerRequest,
        tea.res,
      );
      expect(tea.state.statusCode).toBe(200);
    });

    it("rejects another student in the same institution with 403", async () => {
      const readSpy = vi.spyOn(FileStorageService, "readFile");
      const { res, state } = createMockRes();
      await submissionController.downloadFile(
        { user: studentA2, params: { id: "file_inst_a_1" }, body: {} } as ControllerRequest,
        res,
      );
      expect(state.statusCode).toBe(403);
      expect(readSpy).not.toHaveBeenCalled();
    });

    it("rejects another teacher in the same institution who does not own the section with 403", async () => {
      const readSpy = vi.spyOn(FileStorageService, "readFile");
      const { res, state } = createMockRes();
      await submissionController.downloadFile(
        { user: teacherA2, params: { id: "file_inst_a_1" }, body: {} } as ControllerRequest,
        res,
      );
      expect(state.statusCode).toBe(403);
      expect(readSpy).not.toHaveBeenCalled();
    });

    it("rejects cross-institution file download with 404 (identical to guessed ID) without reading storage", async () => {
      const readSpy = vi.spyOn(FileStorageService, "readFile");

      const guessed = createMockRes();
      await submissionController.downloadFile(
        {
          user: teacherB,
          params: { id: "file_guessed_nonexistent" },
          body: {},
        } as ControllerRequest,
        guessed.res,
      );
      expect(guessed.state.statusCode).toBe(404);

      for (const actor of [teacherB, studentB, adminB]) {
        const { res, state } = createMockRes();
        await submissionController.downloadFile(
          { user: actor, params: { id: "file_inst_a_1" }, body: {} } as ControllerRequest,
          res,
        );
        expect(state.statusCode).toBe(404);
        expect(state.body).toEqual(guessed.state.body);
      }

      expect(readSpy).not.toHaveBeenCalled();
      const fileLookup = sqlQueries.find((q) => /FROM public\.submission_files f/i.test(q.query));
      expect(fileLookup?.query).toMatch(/s\.institution_id\s*=\s*\?/i);
    });
  });
});

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { AuthorizationError, type Assignment, type User } from "@handover/shared";
import type { ControllerRequest, ControllerResponse } from "../../src/modules/auth/auth.controller";
import { submissionController } from "../../src/modules/submissions/submission.controller";
import { db } from "../../src/modules/academic/db";
import { DocumentVerificationService } from "../../src/modules/submissions/documentVerification.service";
import { PythonForensicsService } from "../../src/integrations/pythonForensics.service";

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

const adminA: User = {
  id: "usr_adm_a1",
  institutionId: INST_A,
  email: "admin@a.edu",
  name: "Admin A",
  role: "admin",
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

const studentA1: User = {
  id: "usr_stu_a1",
  institutionId: INST_A,
  email: "alice@a.edu",
  name: "Alice",
  role: "student",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const studentAOtherSec: User = {
  id: "usr_stu_a2",
  institutionId: INST_A,
  email: "bob@a.edu",
  name: "Bob",
  role: "student",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const assignmentA: Assignment = {
  id: "asg_a_1",
  institutionId: INST_A,
  sectionId: "sec_a_1",
  title: "Secret Section A Assignment",
  subject: "CS101",
  description: "Lab 1",
  deadline: "2026-12-31",
  status: "Active",
  createdBy: teacherA1.id,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const sampleTextBase64 = Buffer.from(
  "This is a clean sample lab report document with enough text content for preflight scanning.",
).toString("base64");

function createMockRes() {
  const state: { statusCode: number; body: unknown } = { statusCode: 200, body: null };
  const res = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(data: unknown) {
      state.body = data;
      return res;
    },
  } as unknown as ControllerResponse;
  return { res, state };
}

describe("POST /api/submissions/preflight-scan — assignmentId section & institution scoping", () => {
  beforeEach(() => {
    vi.spyOn(db, "getAssignmentById").mockImplementation(async (assignmentId, institutionId) => {
      if (assignmentId === assignmentA.id && institutionId === INST_A) {
        return assignmentA;
      }
      return null;
    });

    vi.spyOn(db, "assertSectionAccess").mockImplementation(async (sectionId, actor) => {
      if (sectionId !== "sec_a_1") {
        throw new AuthorizationError("Section not found", "NOT_FOUND");
      }
      if (actor.institutionId !== INST_A) {
        throw new AuthorizationError("Access denied across institutions", "FORBIDDEN");
      }
      if (actor.role === "teacher" && actor.id !== teacherA1.id) {
        throw new AuthorizationError("Access denied: you do not own this section", "FORBIDDEN");
      }
      if (actor.role !== "teacher" && actor.role !== "admin") {
        throw new AuthorizationError("Forbidden", "FORBIDDEN");
      }
      return {
        id: "sec_a_1",
        institutionId: INST_A,
        sectionName: "CSE-A",
        courseName: "CS",
        academicYear: "2026-2027",
        teacherId: teacherA1.id,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      };
    });

    vi.spyOn(db, "getActiveStudentForUser").mockImplementation(async (user) => {
      if (user.id === studentA1.id) {
        return {
          id: "stud_a_1",
          userId: studentA1.id,
          institutionId: INST_A,
          sectionId: "sec_a_1",
          name: "Alice",
          rollNumber: "A01",
          email: "alice@a.edu",
          createdAt: "2026-01-01T00:00:00.000Z",
        };
      }
      if (user.id === studentAOtherSec.id) {
        return {
          id: "stud_a_2",
          userId: studentAOtherSec.id,
          institutionId: INST_A,
          sectionId: "sec_a_2",
          name: "Bob",
          rollNumber: "A02",
          email: "bob@a.edu",
          createdAt: "2026-01-01T00:00:00.000Z",
        };
      }
      return null;
    });

    vi.spyOn(DocumentVerificationService, "inspectDocumentBuffer").mockResolvedValue({
      isReadable: true,
      extractedWordCount: 15,
    });

    vi.spyOn(PythonForensicsService, "scanBuffer").mockResolvedValue(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("blocks a teacher from scanning against another teacher's assignment in the same institution (403)", async () => {
    const { res, state } = createMockRes();
    await submissionController.preflightScan(
      {
        user: teacherA2,
        body: {
          assignmentId: assignmentA.id,
          filename: "report.txt",
          fileBase64: sampleTextBase64,
        },
      } as ControllerRequest,
      res,
    );

    expect(state.statusCode).toBe(403);
    expect(JSON.stringify(state.body)).not.toContain(assignmentA.title);
  });

  it("returns 404 for cross-institution teacher (identical to nonexistent assignment)", async () => {
    const missing = createMockRes();
    await submissionController.preflightScan(
      {
        user: teacherB,
        body: {
          assignmentId: "asg_nonexistent",
          filename: "report.txt",
          fileBase64: sampleTextBase64,
        },
      } as ControllerRequest,
      missing.res,
    );

    const crossInst = createMockRes();
    await submissionController.preflightScan(
      {
        user: teacherB,
        body: {
          assignmentId: assignmentA.id,
          filename: "report.txt",
          fileBase64: sampleTextBase64,
        },
      } as ControllerRequest,
      crossInst.res,
    );

    expect(missing.state.statusCode).toBe(404);
    expect(crossInst.state.statusCode).toBe(404);
    expect(crossInst.state.body).toEqual(missing.state.body);
  });

  it("allows the owning teacher, same-institution admin, and enrolled student (200)", async () => {
    for (const actor of [teacherA1, adminA, studentA1]) {
      const { res, state } = createMockRes();
      await submissionController.preflightScan(
        {
          user: actor,
          body: {
            assignmentId: assignmentA.id,
            filename: "report.txt",
            fileBase64: sampleTextBase64,
          },
        } as ControllerRequest,
        res,
      );
      expect(state.statusCode).toBe(200);
    }
  });

  it("keeps blocking a student from another section in the same institution (403)", async () => {
    const { res, state } = createMockRes();
    await submissionController.preflightScan(
      {
        user: studentAOtherSec,
        body: {
          assignmentId: assignmentA.id,
          filename: "report.txt",
          fileBase64: sampleTextBase64,
        },
      } as ControllerRequest,
      res,
    );

    expect(state.statusCode).toBe(403);
  });
});

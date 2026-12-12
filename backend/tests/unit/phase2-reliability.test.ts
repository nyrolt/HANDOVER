import { describe, it, expect, vi, afterEach } from "vitest";
import { db } from "../../src/modules/academic/db";
import { parseAndImportCSV, MAX_CSV_IMPORT_ROWS } from "../../src/modules/academic/teacher.service";
import { submissionController } from "../../src/modules/submissions/submission.controller";
import type { ControllerRequest, ControllerResponse } from "../../src/modules/auth/auth.controller";
import type { User } from "@handover/shared";

const teacherActor: User = {
  id: "usr-unit-teacher-1",
  institutionId: "inst-unit-1",
  email: "teacher@unit.edu",
  name: "Prof. Unit",
  role: "teacher",
  createdAt: new Date().toISOString(),
};

function createMockResponse() {
  const state: { statusCode: number; body: unknown } = { statusCode: 200, body: null };
  const res: ControllerResponse = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(payload) {
      state.body = payload;
    },
  };
  return { res, state };
}

describe("Phase 2 Reliability Unit Tests", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("FIX 4: parseAndImportCSV row cap", () => {
    it("rejects CSV uploads with more than 500 data rows without opening DB queries", async () => {
      vi.spyOn(db, "assertSectionAccess").mockResolvedValue({
        id: "sec-unit-1",
        institutionId: "inst-unit-1",
        sectionName: "CS-101",
        courseName: "Computer Science",
        academicYear: "2026-2027",
        teacherId: teacherActor.id,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      const getStudentsSpy = vi.spyOn(db, "getStudents");
      const addStudentSpy = vi.spyOn(db, "addStudent");

      const header = "RollNo,Name,Email";
      const rows = Array.from(
        { length: MAX_CSV_IMPORT_ROWS + 1 },
        (_, i) => `2026-CS-${i + 1},Student ${i + 1},student${i + 1}@unit.edu`,
      );
      const csvText = [header, ...rows].join("\n");

      const result = await parseAndImportCSV(csvText, "sec-unit-1", teacherActor);

      expect(result.addedCount).toBe(0);
      expect(result.errors).toEqual([
        "CSV import exceeds the maximum limit of 500 rows per upload.",
      ]);
      expect(getStudentsSpy).not.toHaveBeenCalled();
      expect(addStudentSpy).not.toHaveBeenCalled();
    });
  });

  describe("FIX 2: SubmissionController.reviewSubmission gradedMarks validation", () => {
    it.each([-1, 21, Number.NaN, Number.POSITIVE_INFINITY, "15" as unknown as number])(
      "returns HTTP 400 for invalid gradedMarks value: %s",
      async (invalidMarks) => {
        const { res, state } = createMockResponse();
        await submissionController.reviewSubmission(
          {
            user: teacherActor,
            params: { id: "sub-unit-1" },
            body: {
              status: "Approved",
              gradedMarks: invalidMarks,
            },
          } as ControllerRequest,
          res,
        );

        expect(state.statusCode).toBe(400);
        expect(state.body).toMatchObject({
          success: false,
          error: expect.stringMatching(/gradedMarks/i),
        });
      },
    );
  });
});

import { describe, it, expect } from "vitest";
import { teacherController } from "../../src/modules/academic/teacher.controller";
import type { User } from "@handover/shared";
import type { ControllerRequest, ControllerResponse } from "../../src/modules/auth/auth.controller";

const studentUser: User = {
  id: "stu_sync_1",
  institutionId: "inst-college-1",
  email: "student.sync@college.edu",
  name: "Student Sync",
  role: "student",
  createdAt: new Date().toISOString(),
};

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

describe("Teacher Registered-Student Sync RBAC", () => {
  it("forbids students from listing or enrolling registered students", async () => {
    const reqList = { user: studentUser, query: {}, body: {} } as unknown as ControllerRequest;
    const { res: res1, state: s1 } = createMockRes();
    await teacherController.getRegisteredStudents(reqList, res1);
    expect(s1.statusCode).toBe(403);

    const reqEnroll = {
      user: studentUser,
      params: { sectionId: "sec-1" },
      body: { userId: "stu_1" },
    } as unknown as ControllerRequest<{ userId: string; rollNumber?: string }>;
    const { res: res2, state: s2 } = createMockRes();
    await teacherController.enrollRegisteredStudent(reqEnroll, res2);
    expect(s2.statusCode).toBe(403);
  });
});

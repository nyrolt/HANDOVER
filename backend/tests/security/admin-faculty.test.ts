import { describe, it, expect } from "vitest";
import { can } from "@handover/shared";
import { adminController } from "../../src/modules/admin/admin.controller";
import type { User } from "@handover/shared";

interface ControllerRequest {
  user?: User;
  body?: unknown;
}

interface ControllerResponse {
  status(code: number): ControllerResponse;
  json(data: unknown): void;
}

const instA = "inst_a";
const instB = "inst_b";

const adminA: User = {
  id: "adm_a",
  institutionId: instA,
  email: "admin@college.edu",
  name: "Admin A",
  role: "admin",
  createdAt: new Date().toISOString(),
};

const teacherA: User = {
  id: "tea_a",
  institutionId: instA,
  email: "teacher@college.edu",
  name: "Teacher A",
  role: "teacher",
  createdAt: new Date().toISOString(),
};

const studentA: User = {
  id: "stu_a",
  institutionId: instA,
  email: "student@college.edu",
  name: "Student A",
  role: "student",
  createdAt: new Date().toISOString(),
};

function createMockRes() {
  const state: { statusCode: number; body: unknown } = { statusCode: 200, body: null };
  const res: ControllerResponse = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(data: unknown) {
      state.body = data;
    },
  };
  return { res, state };
}

describe("Admin Faculty Provisioning RBAC", () => {
  it("allows institution admin to manage faculty in their own institution only", () => {
    expect(can(adminA, "manage:faculty", "faculty", { institutionId: instA })).toBe(true);
    expect(can(adminA, "manage:faculty", "faculty", { institutionId: instB })).toBe(false);
  });

  it("forbids teachers and students from managing faculty", () => {
    expect(can(teacherA, "manage:faculty", "faculty", { institutionId: instA })).toBe(false);
    expect(can(studentA, "manage:faculty", "faculty", { institutionId: instA })).toBe(false);
  });

  it("returns 403 when non-admin calls AdminController", async () => {
    for (const actor of [teacherA, studentA]) {
      const req = { user: actor, body: {} } as ControllerRequest;
      const { res, state } = createMockRes();
      await adminController.listFaculty(req, res);
      expect(state.statusCode).toBe(403);
    }
  });
});

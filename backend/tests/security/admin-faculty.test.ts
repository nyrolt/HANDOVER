import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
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

  it("returns 403 when non-admin calls AdminController (faculty & audit logs)", async () => {
    for (const actor of [teacherA, studentA]) {
      const req = { user: actor, body: {}, query: {} } as ControllerRequest & {
        query?: Record<string, string>;
      };
      const { res: resFac, state: stateFac } = createMockRes();
      await adminController.listFaculty(req, resFac);
      expect(stateFac.statusCode).toBe(403);

      const { res: resAudit, state: stateAudit } = createMockRes();
      await adminController.listAuditLogs(req, resAudit);
      expect(stateAudit.statusCode).toBe(403);
    }
  });

  it("exposes unified AdminPortal (Faculty + Audit Logs) via both /dashboard and /admin routes", () => {
    const repoRoot = path.resolve(__dirname, "../../..");
    const dashboardSrc = fs.readFileSync(
      path.join(repoRoot, "frontend/src/routes/dashboard.tsx"),
      "utf8",
    );
    const adminRouteSrc = fs.readFileSync(
      path.join(repoRoot, "frontend/src/routes/admin.tsx"),
      "utf8",
    );
    const appLayoutSrc = fs.readFileSync(
      path.join(repoRoot, "frontend/src/components/layout/AppLayout.tsx"),
      "utf8",
    );

    // /dashboard must not block admins from reaching AppLayout
    expect(dashboardSrc).not.toContain('user.role === "admin"');
    expect(dashboardSrc).toContain("<AppLayout />");

    // /admin must delegate authenticated admins to unified AppLayout (no duplicate faculty UI)
    expect(adminRouteSrc).toContain("<AppLayout />");
    expect(adminRouteSrc).not.toContain("interface FacultyMember");

    // AppLayout must wire AdminPortal for institution admins
    expect(appLayoutSrc).toContain("<AdminPortal activeTab={adminTab} />");
  });
});

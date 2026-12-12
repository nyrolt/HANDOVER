import { describe, it, expect } from "vitest";
import { can } from "@handover/shared";
import { marketplaceController } from "../../src/modules/marketplace/marketplace.controller";
import type { User } from "@handover/shared";

interface ControllerRequest {
  user?: User;
  query?: Record<string, string | undefined>;
  params?: Record<string, string | undefined>;
  body?: unknown;
}

interface ControllerResponse {
  status(code: number): ControllerResponse;
  json(data: unknown): ControllerResponse;
  send(data: unknown): ControllerResponse;
  setHeader(name: string, value: string): ControllerResponse;
}

const instA = "inst_a";
const instB = "inst_b";

const studentA: User = {
  id: "stu_a",
  institutionId: instA,
  email: "student.a@college.edu",
  name: "Student A",
  role: "student",
  createdAt: new Date().toISOString(),
};

const studentA2: User = {
  id: "stu_a2",
  institutionId: instA,
  email: "student.a2@college.edu",
  name: "Student A2",
  role: "student",
  createdAt: new Date().toISOString(),
};

const studentB: User = {
  id: "stu_b",
  institutionId: instB,
  email: "student.b@college.edu",
  name: "Student B",
  role: "student",
  createdAt: new Date().toISOString(),
};

const teacherA: User = {
  id: "tea_a",
  institutionId: instA,
  email: "teacher.a@college.edu",
  name: "Teacher A",
  role: "teacher",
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
      return res;
    },
    send(data: unknown) {
      state.body = data;
      return res;
    },
    setHeader() {
      return res;
    },
  };
  return { res, state };
}

describe("Student Marketplace RBAC & Isolation", () => {
  it("allows students in the same institution to read, create, and inquire", () => {
    expect(can(studentA, "read:marketplace", "marketplaceListing", { institutionId: instA })).toBe(
      true,
    );
    expect(
      can(studentA, "create:marketplace", "marketplaceListing", { institutionId: instA }),
    ).toBe(true);
    expect(
      can(studentA, "inquire:marketplace", "marketplaceListing", { institutionId: instA }),
    ).toBe(true);
  });

  it("forbids teachers from all marketplace actions", () => {
    expect(can(teacherA, "read:marketplace", "marketplaceListing", { institutionId: instA })).toBe(
      false,
    );
    expect(
      can(teacherA, "create:marketplace", "marketplaceListing", { institutionId: instA }),
    ).toBe(false);
    expect(
      can(teacherA, "update:marketplace", "marketplaceListing", {
        institutionId: instA,
        targetUserId: teacherA.id,
      }),
    ).toBe(false);
    expect(
      can(teacherA, "delete:marketplace", "marketplaceListing", {
        institutionId: instA,
        targetUserId: teacherA.id,
      }),
    ).toBe(false);
    expect(
      can(teacherA, "inquire:marketplace", "marketplaceListing", { institutionId: instA }),
    ).toBe(false);
  });

  it("blocks cross-institution access and non-owner edits/deletes", () => {
    expect(can(studentB, "read:marketplace", "marketplaceListing", { institutionId: instA })).toBe(
      false,
    );
    expect(
      can(studentA2, "update:marketplace", "marketplaceListing", {
        institutionId: instA,
        targetUserId: studentA.id,
      }),
    ).toBe(false);
    expect(
      can(studentA, "update:marketplace", "marketplaceListing", {
        institutionId: instA,
        targetUserId: studentA.id,
      }),
    ).toBe(true);
  });

  it("returns 403 when a teacher calls MarketplaceController", async () => {
    const req = {
      user: teacherA,
      query: {},
      body: {},
      params: { id: "mkt_1" },
    } as unknown as ControllerRequest;
    const { res, state } = createMockRes();
    await marketplaceController.list(req, res);
    expect(state.statusCode).toBe(403);
  });
});

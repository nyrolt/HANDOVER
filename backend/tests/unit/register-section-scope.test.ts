import { describe, it, expect, vi, beforeEach } from "vitest";
import { serverConfig } from "../../src/config/env";

interface MockSection {
  id: string;
  institution_id: string;
  deleted_at: string | null;
}

const mockSections: MockSection[] = [
  { id: "sec_same_inst", institution_id: serverConfig.institutionId, deleted_at: null },
  { id: "sec_other_inst", institution_id: "inst-other-999", deleted_at: null },
  {
    id: "sec_deleted_inst",
    institution_id: serverConfig.institutionId,
    deleted_at: "2026-01-01T00:00:00.000Z",
  },
];

const sqlCalls: Array<{ query: string; values: unknown[] }> = [];

vi.mock("../../src/config/database", () => {
  const sqlMock = vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("?").replace(/\s+/g, " ").trim();
    sqlCalls.push({ query, values });

    if (/SELECT id FROM public\.sections/i.test(query)) {
      const [secId, instId] = values as [string, string];
      const match = mockSections.find(
        (s) => s.id === secId && s.institution_id === instId && s.deleted_at === null,
      );
      return match ? [{ id: match.id }] : [];
    }

    if (/SELECT id FROM public\.users/i.test(query)) {
      return [];
    }

    if (/INSERT INTO public\.users/i.test(query)) {
      const [userId, instId, email, name, , , authUserId] = values as [
        string,
        string,
        string,
        string,
        string | null,
        string | null,
        string,
      ];
      return [
        {
          id: userId,
          institution_id: instId,
          email,
          name,
          role: "student",
          department: null,
          auth_user_id: authUserId,
          email_verified_at: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          deleted_at: null,
        },
      ];
    }

    return [];
  });

  return {
    sql: sqlMock,
    createSupabaseAuthClient: vi.fn(),
    getSupabaseAdmin: vi.fn(() => ({
      auth: { admin: { deleteUser: vi.fn() } },
    })),
    supabase: null,
    supabaseAdmin: null,
  };
});

import { authService } from "../../src/modules/auth/auth.service";

describe("POST /api/auth/register — sectionId institution validation", () => {
  beforeEach(() => {
    sqlCalls.length = 0;
  });

  it("rejects a sectionId belonging to a different institution with 400 before creating auth user", async () => {
    const signUpOverride = vi.fn(async () => ({
      user: { id: "auth-should-not-run", identities: [{}] },
      error: null,
    }));

    const result = await authService.registerPublicStudent(
      {
        name: "Cross Tenant Student",
        email: "cross.student@college.edu",
        password: "Password123!",
        sectionId: "sec_other_inst",
      },
      { signUpOverride },
    );

    expect(result.success).toBe(false);
    expect(result.statusCode).toBe(400);
    expect(signUpOverride).not.toHaveBeenCalled();
    expect(sqlCalls.some((c) => /INSERT INTO public\.users/i.test(c.query))).toBe(false);
  });

  it("rejects a nonexistent or soft-deleted sectionId with the same 400 response", async () => {
    const signUpOverride = vi.fn(async () => ({
      user: { id: "auth-should-not-run", identities: [{}] },
      error: null,
    }));

    const nonexistent = await authService.registerPublicStudent(
      {
        name: "Missing Section Student",
        email: "missing.sec@college.edu",
        password: "Password123!",
        sectionId: "sec_does_not_exist",
      },
      { signUpOverride },
    );
    const deleted = await authService.registerPublicStudent(
      {
        name: "Deleted Section Student",
        email: "deleted.sec@college.edu",
        password: "Password123!",
        sectionId: "sec_deleted_inst",
      },
      { signUpOverride },
    );

    expect(nonexistent.success).toBe(false);
    expect(nonexistent.statusCode).toBe(400);
    expect(deleted.success).toBe(false);
    expect(deleted.statusCode).toBe(400);
    expect(signUpOverride).not.toHaveBeenCalled();
  });

  it("allows registration when sectionId belongs to the same institution", async () => {
    const signUpOverride = vi.fn(async () => ({
      user: { id: "auth-valid-1", identities: [{}] },
      error: null,
    }));

    const result = await authService.registerPublicStudent(
      {
        name: "Valid Student",
        email: "valid.sec@college.edu",
        password: "Password123!",
        sectionId: "sec_same_inst",
      },
      { signUpOverride },
    );

    expect(result.success).toBe(true);
    expect(result.statusCode).toBe(201);
    expect(signUpOverride).toHaveBeenCalledTimes(1);
    const insertCall = sqlCalls.find((c) => /INSERT INTO public\.users/i.test(c.query));
    expect(insertCall).toBeDefined();
    expect(insertCall?.values).toContain("sec_same_inst");
  });

  it("allows registration when sectionId is omitted", async () => {
    const signUpOverride = vi.fn(async () => ({
      user: { id: "auth-valid-2", identities: [{}] },
      error: null,
    }));

    const result = await authService.registerPublicStudent(
      {
        name: "No Section Student",
        email: "nosec@college.edu",
        password: "Password123!",
      },
      { signUpOverride },
    );

    expect(result.success).toBe(true);
    expect(result.statusCode).toBe(201);
    expect(sqlCalls.some((c) => /SELECT id FROM public\.sections/i.test(c.query))).toBe(false);
  });
});

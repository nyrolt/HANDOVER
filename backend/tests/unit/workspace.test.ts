import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  can,
  AuthorizationError,
  WorkspaceResourceIdSchema,
  WorkspaceProjectIdSchema,
  LabDocumentIdSchema,
  TeamPostIdSchema,
  TeamApplicationIdSchema,
  TeamMemberIdSchema,
  CreateWorkspaceResourceSchema,
  CreateWorkspaceProjectSchema,
  CreateLabDocumentSchema,
  CreateTeamPostSchema,
  CreateTeamApplicationSchema,
  ReviewTeamApplicationSchema,
  type User,
} from "@handover/shared";

interface MockResourceRow {
  id: string;
  institution_id: string;
  owner_user_id: string;
  section_id: string | null;
  project_group_id: string | null;
  section_course_name: string | null;
  visibility: string;
  attachment_filename: string | null;
  attachment_storage_path: string | null;
  attachment_mime_type: string | null;
  deleted_at: string | null;
}

interface MockTeamPostRow {
  id: string;
  institution_id: string;
  leader_user_id: string;
  title: string;
  status: string;
  current_members: number;
  max_members: number;
  deleted_at: string | null;
}

interface MockTeamAppRow {
  id: string;
  team_post_id: string;
  institution_id: string;
  applicant_user_id: string;
  status: string;
}

interface MockState {
  students: Array<{
    institution_id: string;
    user_id: string;
    section_id: string | null;
    project_group_id: string | null;
    course_name: string | null;
  }>;
  resources: MockResourceRow[];
  projects: MockResourceRow[];
  labDocs: Array<{
    id: string;
    institution_id: string;
    owner_user_id: string;
    section_id: string | null;
    section_course_name: string | null;
    visibility: string;
    original_filename: string;
    storage_path: string;
    file_mime_type: string;
    deleted_at: string | null;
  }>;
  teamPosts: MockTeamPostRow[];
  teamApps: MockTeamAppRow[];
  teamMembers: Array<{ id: string; team_post_id: string; institution_id: string; user_id: string }>;
  txLock: Promise<void>;
}

const mockState: MockState = {
  students: [],
  resources: [],
  projects: [],
  labDocs: [],
  teamPosts: [],
  teamApps: [],
  teamMembers: [],
  txLock: Promise.resolve(),
};

vi.mock("../../src/config/database", () => {
  const execSql = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join("?").replace(/\s+/g, " ").trim();

    if (/FROM public\.students st/i.test(query)) {
      const [instId, userId] = values.map((v) => String(v ?? ""));
      return mockState.students.filter((s) => s.institution_id === instId && s.user_id === userId);
    }

    if (/FROM public\.workspace_resources r/i.test(query)) {
      const [id, instId] = values.map((v) => String(v ?? ""));
      return mockState.resources.filter(
        (r) => r.id === id && r.institution_id === instId && !r.deleted_at,
      );
    }

    if (
      /SELECT id, owner_user_id, attachment_storage_path FROM public\.workspace_resources/i.test(
        query,
      )
    ) {
      const [id, instId] = values.map((v) => String(v ?? ""));
      return mockState.resources.filter(
        (r) => r.id === id && r.institution_id === instId && !r.deleted_at,
      );
    }

    if (/UPDATE public\.workspace_resources SET deleted_at/i.test(query)) {
      const [id, instId] = values.map((v) => String(v ?? ""));
      const row = mockState.resources.find((r) => r.id === id && r.institution_id === instId);
      if (row) row.deleted_at = new Date().toISOString();
      return [];
    }

    if (/FROM public\.workspace_projects p/i.test(query)) {
      const [id, instId] = values.map((v) => String(v ?? ""));
      return mockState.projects.filter(
        (p) => p.id === id && p.institution_id === instId && !p.deleted_at,
      );
    }

    if (/FROM public\.workspace_projects WHERE id =/i.test(query)) {
      const [id, instId] = values.map((v) => String(v ?? ""));
      return mockState.projects.filter(
        (p) => p.id === id && p.institution_id === instId && !p.deleted_at,
      );
    }

    if (/FROM public\.workspace_lab_documents d/i.test(query)) {
      const [id, instId] = values.map((v) => String(v ?? ""));
      return mockState.labDocs.filter(
        (d) => d.id === id && d.institution_id === instId && !d.deleted_at,
      );
    }

    if (/FROM public\.workspace_lab_documents WHERE id =/i.test(query)) {
      const [id, instId] = values.map((v) => String(v ?? ""));
      return mockState.labDocs.filter(
        (d) => d.id === id && d.institution_id === instId && !d.deleted_at,
      );
    }

    if (
      /FROM public\.workspace_team_applications a JOIN public\.workspace_team_posts t/i.test(query)
    ) {
      const [appId, instId] = values.map((v) => String(v ?? ""));
      const app = mockState.teamApps.find((a) => a.id === appId && a.institution_id === instId);
      if (!app) return [];
      const post = mockState.teamPosts.find((p) => p.id === app.team_post_id && !p.deleted_at);
      if (!post) return [];
      return [
        {
          id: app.id,
          team_post_id: app.team_post_id,
          applicant_user_id: app.applicant_user_id,
          status: app.status,
          leader_user_id: post.leader_user_id,
          current_members: post.current_members,
          max_members: post.max_members,
        },
      ];
    }

    if (/SELECT current_members, max_members FROM public\.workspace_team_posts/i.test(query)) {
      const [postId, instId] = values.map((v) => String(v ?? ""));
      return mockState.teamPosts.filter((p) => p.id === postId && p.institution_id === instId);
    }

    if (/FROM public\.workspace_team_posts WHERE id =/i.test(query)) {
      const [postId, instId] = values.map((v) => String(v ?? ""));
      return mockState.teamPosts.filter(
        (p) => p.id === postId && p.institution_id === instId && !p.deleted_at,
      );
    }

    if (/SELECT id, status FROM public\.workspace_team_applications/i.test(query)) {
      const [postId, userId, instId] = values.map((v) => String(v ?? ""));
      return mockState.teamApps.filter(
        (a) =>
          a.team_post_id === postId &&
          a.applicant_user_id === userId &&
          a.institution_id === instId,
      );
    }

    if (
      /SELECT id, applicant_user_id, status FROM public\.workspace_team_applications/i.test(query)
    ) {
      const [appId, instId] = values.map((v) => String(v ?? ""));
      return mockState.teamApps.filter((a) => a.id === appId && a.institution_id === instId);
    }

    if (/INSERT INTO public\.workspace_team_applications/i.test(query)) {
      const [id, teamPostId, instId, applicantUserId] = values.map((v) => String(v ?? ""));
      mockState.teamApps.push({
        id,
        team_post_id: teamPostId,
        institution_id: instId,
        applicant_user_id: applicantUserId,
        status: "pending",
      });
      return [];
    }

    if (/UPDATE public\.workspace_team_applications SET status = 'accepted'/i.test(query)) {
      const [appId, instId] = values.map((v) => String(v ?? ""));
      const app = mockState.teamApps.find((a) => a.id === appId && a.institution_id === instId);
      if (app) app.status = "accepted";
      return [];
    }

    if (/UPDATE public\.workspace_team_applications SET status = 'rejected'/i.test(query)) {
      const [appId, instId] = values.map((v) => String(v ?? ""));
      const app = mockState.teamApps.find((a) => a.id === appId && a.institution_id === instId);
      if (app) app.status = "rejected";
      return [];
    }

    if (/UPDATE public\.workspace_team_applications SET status = 'withdrawn'/i.test(query)) {
      const [appId, instId] = values.map((v) => String(v ?? ""));
      const app = mockState.teamApps.find((a) => a.id === appId && a.institution_id === instId);
      if (app) app.status = "withdrawn";
      return [];
    }

    if (/INSERT INTO public\.workspace_team_members/i.test(query)) {
      const [id, teamPostId, instId, userId] = values.map((v) => String(v ?? ""));
      const exists = mockState.teamMembers.some(
        (m) => m.team_post_id === teamPostId && m.user_id === userId,
      );
      if (!exists) {
        mockState.teamMembers.push({
          id,
          team_post_id: teamPostId,
          institution_id: instId,
          user_id: userId,
        });
      }
      return [];
    }

    if (
      /UPDATE public\.workspace_team_posts SET current_members = current_members \+ 1/i.test(query)
    ) {
      const [postId, instId] = values.map((v) => String(v ?? ""));
      const post = mockState.teamPosts.find((p) => p.id === postId && p.institution_id === instId);
      if (post) post.current_members += 1;
      return [];
    }

    return [];
  };

  const sqlFn = Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) => execSql(strings, ...values),
    {
      // Serialize transactions sequentially to simulate Postgres FOR UPDATE row locking
      begin: async <T>(fn: (tx: typeof execSql) => Promise<T>): Promise<T> => {
        const prev = mockState.txLock;
        let release!: () => void;
        mockState.txLock = new Promise<void>((r) => {
          release = r;
        });
        await prev;
        try {
          return await fn(execSql);
        } finally {
          release();
        }
      },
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

vi.mock("../../src/integrations/fileStorage.service", () => ({
  FileStorageService: {
    validateMagicBytes: vi.fn(() => ({ valid: true, detectedMime: "application/pdf" })),
    sanitizeFilename: vi.fn((name: string) => name.replace(/[^a-zA-Z0-9._-]/g, "_")),
    saveBuffer: vi.fn(),
    readFile: vi.fn(async () => Buffer.from("%PDF-1.4 mock")),
    deleteFile: vi.fn(async () => true),
  },
}));

vi.mock("../../src/modules/security/auditLog.service", () => ({
  AuditLogService: {
    record: vi.fn(async () => undefined),
  },
}));

import { workspaceController } from "../../src/modules/workspace/workspace.controller.js";
import { WorkspaceService } from "../../src/modules/workspace/workspace.service.js";
import type {
  ControllerRequest,
  ControllerResponse,
} from "../../src/modules/auth/auth.controller.js";

function createMockRes() {
  const state: { statusCode: number; body: unknown; headers: Record<string, string> } = {
    statusCode: 200,
    body: undefined,
    headers: {},
  };
  const res = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      state.body = payload;
      return res;
    },
    setHeader(name: string, value: string) {
      state.headers[name.toLowerCase()] = value;
      return res;
    },
    send(payload: unknown) {
      state.body = payload;
      return res;
    },
  } as ControllerResponse & { send: (payload: unknown) => unknown };
  return { res, state };
}

const studentA: User = {
  id: "user_student_a",
  email: "a@inst.edu",
  name: "Student A",
  role: "student",
  institutionId: "inst_1",
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const studentB: User = {
  ...studentA,
  id: "user_student_b",
  email: "b@inst.edu",
  name: "Student B",
};

const studentC: User = {
  ...studentA,
  id: "user_student_c",
  email: "c@inst.edu",
  name: "Student C",
};

const studentOtherInst: User = {
  ...studentA,
  id: "user_student_other",
  institutionId: "inst_2",
};

const teacherA: User = {
  ...studentA,
  id: "user_teacher_a",
  role: "teacher",
};

const adminA: User = {
  ...studentA,
  id: "user_admin_a",
  role: "admin",
};

beforeEach(() => {
  mockState.students = [
    {
      institution_id: "inst_1",
      user_id: studentA.id,
      section_id: "sec_a",
      project_group_id: "grp_1",
      course_name: "Computer Science",
    },
    {
      institution_id: "inst_1",
      user_id: studentB.id,
      section_id: "sec_b",
      project_group_id: "grp_2",
      course_name: "Mechanical Engineering",
    },
    {
      institution_id: "inst_1",
      user_id: studentC.id,
      section_id: "sec_a",
      project_group_id: "grp_1",
      course_name: "Computer Science",
    },
  ];
  mockState.resources = [
    {
      id: "res_11111111",
      institution_id: "inst_1",
      owner_user_id: studentA.id,
      section_id: "sec_a",
      project_group_id: "grp_1",
      section_course_name: "Computer Science",
      visibility: "private",
      attachment_filename: "private-notes.pdf",
      attachment_storage_path: "workspace-resources/private-notes.pdf",
      attachment_mime_type: "application/pdf",
      deleted_at: null,
    },
    {
      id: "res_22222222",
      institution_id: "inst_1",
      owner_user_id: studentA.id,
      section_id: "sec_a",
      project_group_id: "grp_1",
      section_course_name: "Computer Science",
      visibility: "section",
      attachment_filename: "sec-a-notes.pdf",
      attachment_storage_path: "workspace-resources/sec-a-notes.pdf",
      attachment_mime_type: "application/pdf",
      deleted_at: null,
    },
  ];
  mockState.projects = [
    {
      id: "wprj_11111111",
      institution_id: "inst_1",
      owner_user_id: studentA.id,
      section_id: "sec_a",
      project_group_id: null,
      section_course_name: "Computer Science",
      visibility: "private",
      attachment_filename: "arch.pdf",
      attachment_storage_path: "workspace-projects/arch.pdf",
      attachment_mime_type: "application/pdf",
      deleted_at: null,
    },
  ];
  mockState.labDocs = [
    {
      id: "lab_11111111",
      institution_id: "inst_1",
      owner_user_id: studentA.id,
      section_id: "sec_a",
      section_course_name: "Computer Science",
      visibility: "private",
      original_filename: "lab1.pdf",
      storage_path: "workspace-lab-docs/lab1.pdf",
      file_mime_type: "application/pdf",
      deleted_at: null,
    },
  ];
  mockState.teamPosts = [
    {
      id: "team_11111111",
      institution_id: "inst_1",
      leader_user_id: studentA.id,
      title: "AI Systems Team",
      status: "open",
      current_members: 1,
      max_members: 2,
      deleted_at: null,
    },
  ];
  mockState.teamApps = [];
  mockState.teamMembers = [
    {
      id: "tmem_leader",
      team_post_id: "team_11111111",
      institution_id: "inst_1",
      user_id: studentA.id,
    },
  ];
  mockState.txLock = Promise.resolve();
});

describe("Workspace RBAC permissions", () => {
  it("allows students and teachers to read and create workspace items in their institution", () => {
    expect(can(studentA, "read:workspace", "workspaceResource", { institutionId: "inst_1" })).toBe(
      true,
    );
    expect(
      can(studentA, "create:workspace", "workspaceResource", { institutionId: "inst_1" }),
    ).toBe(true);
    expect(can(studentA, "create:workspace", "workspaceProject", { institutionId: "inst_1" })).toBe(
      true,
    );
    expect(can(studentA, "create:workspace", "labDocument", { institutionId: "inst_1" })).toBe(
      true,
    );
    expect(can(studentA, "create:workspace", "teamPost", { institutionId: "inst_1" })).toBe(true);
    expect(can(studentA, "apply:team", "teamApplication", { institutionId: "inst_1" })).toBe(true);
    expect(can(teacherA, "read:workspace", "workspaceResource", { institutionId: "inst_1" })).toBe(
      true,
    );
  });

  it("denies cross-institution workspace access", () => {
    expect(
      can(studentOtherInst, "read:workspace", "workspaceResource", { institutionId: "inst_1" }),
    ).toBe(false);
    expect(
      can(studentOtherInst, "create:workspace", "workspaceProject", { institutionId: "inst_1" }),
    ).toBe(false);
    expect(
      can(studentOtherInst, "apply:team", "teamApplication", { institutionId: "inst_1" }),
    ).toBe(false);
  });

  it("enforces owner-only update and delete for students while allowing admin", () => {
    expect(
      can(studentA, "update:workspace", "workspaceResource", {
        institutionId: "inst_1",
        targetUserId: studentA.id,
      }),
    ).toBe(true);
    expect(
      can(studentB, "update:workspace", "workspaceResource", {
        institutionId: "inst_1",
        targetUserId: studentA.id,
      }),
    ).toBe(false);
    expect(
      can(studentB, "delete:workspace", "workspaceProject", {
        institutionId: "inst_1",
        targetUserId: studentA.id,
      }),
    ).toBe(false);
    expect(
      can(studentB, "manage:team", "teamPost", {
        institutionId: "inst_1",
        targetUserId: studentA.id,
      }),
    ).toBe(false);
    expect(
      can(studentA, "manage:team", "teamPost", {
        institutionId: "inst_1",
        targetUserId: studentA.id,
      }),
    ).toBe(true);
    expect(
      can(adminA, "delete:workspace", "workspaceResource", {
        institutionId: "inst_1",
        targetUserId: studentA.id,
      }),
    ).toBe(true);
  });
});

describe("Workspace Zod validators", () => {
  it("validates prefixed resource IDs and rejects wrong prefixes or malformed values", () => {
    expect(WorkspaceResourceIdSchema.safeParse("res_12345678").success).toBe(true);
    expect(WorkspaceResourceIdSchema.safeParse("wprj_12345678").success).toBe(false);
    expect(WorkspaceProjectIdSchema.safeParse("wprj_abcdef12").success).toBe(true);
    expect(LabDocumentIdSchema.safeParse("lab_abcdef12").success).toBe(true);
    expect(TeamPostIdSchema.safeParse("team_abcdef12").success).toBe(true);
    expect(TeamApplicationIdSchema.safeParse("tapp_abcdef12").success).toBe(true);
    expect(TeamMemberIdSchema.safeParse("tmem_abcdef12").success).toBe(true);
    expect(TeamPostIdSchema.safeParse("team_' OR 1=1--").success).toBe(false);
  });

  it("validates create payloads for notes, projects, lab docs, teams, and applications", () => {
    expect(
      CreateWorkspaceResourceSchema.safeParse({
        title: "OS Unit 1 Notes",
        subject: "Operating Systems",
        category: "Lecture Notes",
        visibility: "section",
        tags: ["os", "scheduling"],
      }).success,
    ).toBe(true);

    expect(
      CreateWorkspaceProjectSchema.safeParse({
        title: "Distributed Cache",
        shortDescription: "In-memory cache",
        subject: "Distributed Systems",
        category: "Systems",
        technologies: ["TypeScript", "Redis"],
        visibility: "institution",
      }).success,
    ).toBe(true);

    expect(
      CreateLabDocumentSchema.safeParse({
        title: "Lab 3: Sockets",
        subject: "Computer Networks",
        category: "Lab Manual",
        visibility: "section",
        filename: "lab3.pdf",
        fileBase64: "JVBERi0xLjQK",
      }).success,
    ).toBe(true);

    expect(
      CreateTeamPostSchema.safeParse({
        title: "Smart Attendance System",
        description: "Looking for ML and backend teammates for capstone.",
        subject: "Capstone Project",
        maxMembers: 4,
        visibility: "institution",
      }).success,
    ).toBe(true);

    expect(
      CreateTeamApplicationSchema.safeParse({
        introduction: "I have built two Express APIs and a React dashboard.",
        relevantSkills: "TypeScript, PostgreSQL",
        interestNote: "Excited to contribute to the backend and database design.",
      }).success,
    ).toBe(true);

    expect(ReviewTeamApplicationSchema.safeParse({ decision: "accepted" }).success).toBe(true);
    expect(ReviewTeamApplicationSchema.safeParse({ decision: "pending" }).success).toBe(false);
  });
});

describe("Workspace security enforcement (tenant isolation, visibility, ownership, downloads)", () => {
  it("blocks cross-institution access with 404/null on reads, downloads, deletes, and applications", async () => {
    expect(
      await WorkspaceService.getResourceAttachment(studentOtherInst, "res_11111111"),
    ).toBeNull();
    expect(
      await WorkspaceService.getProjectAttachment(studentOtherInst, "wprj_11111111"),
    ).toBeNull();
    expect(await WorkspaceService.getLabDocumentFile(studentOtherInst, "lab_11111111")).toBeNull();
    expect(await WorkspaceService.deleteResource(studentOtherInst, "res_11111111")).toBe(false);
    await expect(
      WorkspaceService.applyToTeam(studentOtherInst, "team_11111111", {
        introduction: "Cross-tenant applicant attempt.",
        relevantSkills: "Node.js",
        interestNote: "",
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("blocks unauthorized downloads of private and other-section files with 403 while allowing owner/same-section", async () => {
    await expect(
      WorkspaceService.getResourceAttachment(studentB, "res_11111111"),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      WorkspaceService.getResourceAttachment(studentB, "res_22222222"),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      WorkspaceService.getProjectAttachment(studentB, "wprj_11111111"),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      WorkspaceService.getLabDocumentFile(studentB, "lab_11111111"),
    ).rejects.toBeInstanceOf(AuthorizationError);

    // Owner can download private file; same-section student C can download section file
    const ownerFile = await WorkspaceService.getResourceAttachment(studentA, "res_11111111");
    expect(ownerFile?.filename).toBe("private-notes.pdf");

    const sectionPeerFile = await WorkspaceService.getResourceAttachment(studentC, "res_22222222");
    expect(sectionPeerFile?.filename).toBe("sec-a-notes.pdf");
  });

  it("enforces owner-only editing, deletion, and team management", async () => {
    await expect(
      WorkspaceService.updateResource(studentB, "res_11111111", { title: "Hijacked Title" }),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(WorkspaceService.deleteResource(studentB, "res_11111111")).rejects.toBeInstanceOf(
      AuthorizationError,
    );
    await expect(WorkspaceService.deleteProject(studentB, "wprj_11111111")).rejects.toBeInstanceOf(
      AuthorizationError,
    );
    await expect(
      WorkspaceService.deleteLabDocument(studentB, "lab_11111111"),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      WorkspaceService.updateTeamPost(studentB, "team_11111111", { status: "closed" }),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      WorkspaceService.listTeamApplications(studentB, "team_11111111"),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("sets hardened download headers on authorized download and rejects unauthorized with 403", async () => {
    const { res: okRes, state: okState } = createMockRes();
    await workspaceController.downloadResourceAttachment(
      { user: studentA, params: { id: "res_11111111" }, body: {} } as ControllerRequest,
      okRes,
    );
    expect(okState.statusCode).toBe(200);
    expect(okState.headers["content-disposition"]).toBe('attachment; filename="private-notes.pdf"');
    expect(okState.headers["x-content-type-options"]).toBe("nosniff");

    const { res: denyRes, state: denyState } = createMockRes();
    await workspaceController.downloadResourceAttachment(
      { user: studentB, params: { id: "res_11111111" }, body: {} } as ControllerRequest,
      denyRes,
    );
    expect(denyState.statusCode).toBe(403);

    const { res: crossRes, state: crossState } = createMockRes();
    await workspaceController.downloadResourceAttachment(
      { user: studentOtherInst, params: { id: "res_11111111" }, body: {} } as ControllerRequest,
      crossRes,
    );
    expect(crossState.statusCode).toBe(404);
  });
});

describe("Workspace Team Finder application & concurrency invariants", () => {
  it("prevents leader self-application and duplicate applications", async () => {
    await expect(
      WorkspaceService.applyToTeam(studentA, "team_11111111", {
        introduction: "Leader trying to apply to own team.",
        relevantSkills: "TypeScript",
        interestNote: "",
      }),
    ).rejects.toMatchObject({ statusCode: 400 });

    const created = await WorkspaceService.applyToTeam(studentB, "team_11111111", {
      introduction: "Experienced with backend services.",
      relevantSkills: "TypeScript, SQL",
      interestNote: "Interested in distributed systems.",
    });
    expect(created.status).toBe("pending");

    await expect(
      WorkspaceService.applyToTeam(studentB, "team_11111111", {
        introduction: "Duplicate application attempt.",
        relevantSkills: "TypeScript",
        interestNote: "",
      }),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("enforces team capacity under concurrent acceptance of two different applicants for 1 remaining seat", async () => {
    const appB = await WorkspaceService.applyToTeam(studentB, "team_11111111", {
      introduction: "Applicant B introduction text.",
      relevantSkills: "React",
      interestNote: "",
    });
    const appC = await WorkspaceService.applyToTeam(studentC, "team_11111111", {
      introduction: "Applicant C introduction text.",
      relevantSkills: "Python",
      interestNote: "",
    });

    const results = await Promise.allSettled([
      WorkspaceService.reviewApplication(studentA, appB.id, { decision: "accepted" }),
      WorkspaceService.reviewApplication(studentA, appC.id, { decision: "accepted" }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ statusCode: 409 });
    expect(mockState.teamPosts[0]?.current_members).toBe(2);
    expect(mockState.teamMembers).toHaveLength(2);
  });

  it("blocks non-applicant from withdrawing another student's application", async () => {
    const appB = await WorkspaceService.applyToTeam(studentB, "team_11111111", {
      introduction: "Applicant B introduction text.",
      relevantSkills: "React",
      interestNote: "",
    });
    await expect(WorkspaceService.withdrawApplication(studentC, appB.id)).rejects.toBeInstanceOf(
      AuthorizationError,
    );
  });
});

describe("Workspace controller input & auth guards", () => {
  it("returns 401 when unauthenticated", async () => {
    const { res, state } = createMockRes();
    await workspaceController.listResources({ query: {} } as ControllerRequest, res);
    expect(state.statusCode).toBe(401);
  });

  it("returns 400 on malformed :id param across all ID-bearing routes before hitting SQL", async () => {
    const cases: Array<() => Promise<unknown>> = [
      async () => {
        const { res, state } = createMockRes();
        await workspaceController.updateResource(
          { user: studentA, params: { id: "bad_id" }, body: {} } as ControllerRequest,
          res,
        );
        expect(state.statusCode).toBe(400);
      },
      async () => {
        const { res, state } = createMockRes();
        await workspaceController.deleteResource(
          { user: studentA, params: { id: "bad_id" }, body: {} } as ControllerRequest,
          res,
        );
        expect(state.statusCode).toBe(400);
      },
      async () => {
        const { res, state } = createMockRes();
        await workspaceController.downloadResourceAttachment(
          { user: studentA, params: { id: "wprj_12345678" }, body: {} } as ControllerRequest,
          res,
        );
        expect(state.statusCode).toBe(400);
      },
      async () => {
        const { res, state } = createMockRes();
        await workspaceController.updateProject(
          { user: studentA, params: { id: "res_12345678" }, body: {} } as ControllerRequest,
          res,
        );
        expect(state.statusCode).toBe(400);
      },
      async () => {
        const { res, state } = createMockRes();
        await workspaceController.deleteLabDocument(
          { user: studentA, params: { id: "team_12345678" }, body: {} } as ControllerRequest,
          res,
        );
        expect(state.statusCode).toBe(400);
      },
      async () => {
        const { res, state } = createMockRes();
        await workspaceController.applyToTeam(
          { user: studentA, params: { id: "wrong_1234" }, body: {} } as ControllerRequest,
          res,
        );
        expect(state.statusCode).toBe(400);
      },
      async () => {
        const { res, state } = createMockRes();
        await workspaceController.withdrawApplication(
          { user: studentA, params: { id: "team_12345678" }, body: {} } as ControllerRequest,
          res,
        );
        expect(state.statusCode).toBe(400);
      },
      async () => {
        const { res, state } = createMockRes();
        await workspaceController.reviewApplication(
          { user: studentA, params: { id: "team_12345678" }, body: {} } as ControllerRequest,
          res,
        );
        expect(state.statusCode).toBe(400);
      },
      async () => {
        const { res, state } = createMockRes();
        await workspaceController.removeTeamMember(
          {
            user: studentA,
            params: { id: "team_12345678", memberId: "bad_member" },
            body: {},
          } as ControllerRequest,
          res,
        );
        expect(state.statusCode).toBe(400);
      },
    ];

    for (const runCase of cases) {
      await runCase();
    }
  });
});

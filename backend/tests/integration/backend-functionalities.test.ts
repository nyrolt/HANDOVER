import crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "../../src/config/database";
import { studentController } from "../../src/modules/academic/student.controller";
import { teacherController } from "../../src/modules/academic/teacher.controller";
import { db } from "../../src/modules/academic/db";
import { can } from "@handover/shared";
import type { Section, User } from "@handover/shared";

function createMockResponse() {
  const res: {
    statusCode: number;
    data: unknown;
    cookies: Record<string, { value: string; options: Record<string, unknown> }>;
    clearedCookies: string[];
    status: (code: number) => typeof res;
    json: (payload: unknown) => typeof res;
    cookie: (name: string, val: string, opts: Record<string, unknown>) => typeof res;
    clearCookie: (name: string) => typeof res;
  } = {
    statusCode: 200,
    data: null,
    cookies: {},
    clearedCookies: [],
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.data = payload;
      return this;
    },
    cookie(name: string, val: string, opts: Record<string, unknown>) {
      this.cookies[name] = { value: val, options: opts };
      return this;
    },
    clearCookie(name: string) {
      this.clearedCookies.push(name);
      return this;
    },
  };
  return res;
}

describe("Backend Architecture & Complete Functionalities", () => {
  const testInstId = `inst-test-bf-${crypto.randomUUID().slice(0, 8)}`;
  const teacherId = `usr-test-bf-t-${crypto.randomUUID().slice(0, 8)}`;
  const studentId = `usr-test-bf-s-${crypto.randomUUID().slice(0, 8)}`;

  const teacherUser: User = {
    id: teacherId,
    name: "Fixture Faculty",
    email: `faculty.${testInstId}@example.com`,
    role: "teacher",
    department: "Computer Science",
    institutionId: testInstId,
    createdAt: new Date().toISOString(),
  };

  const studentUser: User = {
    id: studentId,
    name: "Fixture Student",
    email: `student.${testInstId}@example.com`,
    role: "student",
    institutionId: testInstId,
    createdAt: new Date().toISOString(),
  };

  let baseSection: Section;

  beforeAll(async () => {
    await sql`
      INSERT INTO public.institutions (id, name, code, created_at, updated_at)
      VALUES (${testInstId}, 'Test BF Institution', 'TEST-BF', NOW(), NOW())
    `;
    await sql`
      INSERT INTO public.users (id, institution_id, email, name, role, department, email_verified_at, created_at, updated_at)
      VALUES
        (${teacherUser.id}, ${testInstId}, ${teacherUser.email}, ${teacherUser.name}, 'teacher', 'Computer Science', NOW(), NOW(), NOW()),
        (${studentUser.id}, ${testInstId}, ${studentUser.email}, ${studentUser.name}, 'student', NULL, NOW(), NOW(), NOW())
    `;

    baseSection = await db.createSection(
      {
        sectionName: "CS-301: Algorithms & Data Structures",
        courseName: "Computer Science",
        academicYear: "2026-2027",
      },
      teacherUser,
    );

    const enrolled = await db.addStudent(
      {
        name: studentUser.name,
        email: studentUser.email,
        rollNumber: "2024-CS-001",
        sectionId: baseSection.id,
      },
      teacherUser,
    );
    await sql`UPDATE public.students SET user_id = ${studentUser.id} WHERE id = ${enrolled.id}`;
  });

  afterAll(async () => {
    await sql`DELETE FROM public.activity_logs WHERE institution_id = ${testInstId}`.catch(
      () => {},
    );
    await sql`DELETE FROM public.institutions WHERE id = ${testInstId}`.catch(() => {});
  });

  describe("NO MONGODB GUARANTEE", () => {
    it("should ensure no mongodb or mongoose packages are installed in the project", () => {
      const rootPkg = JSON.parse(
        fs.readFileSync(path.resolve(__dirname, "../../../package.json"), "utf8"),
      );
      const backendPkg = JSON.parse(
        fs.readFileSync(path.resolve(__dirname, "../../package.json"), "utf8"),
      );
      const sharedPkg = JSON.parse(
        fs.readFileSync(path.resolve(__dirname, "../../../shared/package.json"), "utf8"),
      );
      const frontendPkg = JSON.parse(
        fs.readFileSync(path.resolve(__dirname, "../../../frontend/package.json"), "utf8"),
      );

      const allDeps = {
        ...rootPkg.dependencies,
        ...rootPkg.devDependencies,
        ...backendPkg.dependencies,
        ...backendPkg.devDependencies,
        ...sharedPkg.dependencies,
        ...sharedPkg.devDependencies,
        ...frontendPkg.dependencies,
        ...frontendPkg.devDependencies,
      };

      expect(allDeps["mongoose"]).toBeUndefined();
      expect(allDeps["mongodb"]).toBeUndefined();
    });
  });

  describe("Teacher Management Endpoints", () => {
    it("should allow teacher to create, retrieve, and soft-delete class sections", async () => {
      const createRes = createMockResponse();
      await teacherController.createSection(
        {
          user: teacherUser,
          body: {
            sectionName: "AI & ML - Section C",
            courseName: "Artificial Intelligence",
            academicYear: "2026-2027",
          },
        },
        createRes,
      );

      expect(createRes.statusCode).toBe(201);
      const newSection = (createRes.data as { data: { id: string; sectionName: string } }).data;
      expect(newSection.sectionName).toBe("AI & ML - Section C");

      const listRes = createMockResponse();
      await teacherController.getSections({ user: teacherUser, body: {} }, listRes);
      const sections = (listRes.data as { data: Array<{ id: string }> }).data;
      expect(sections.some((s) => s.id === newSection.id)).toBe(true);

      const updRes = createMockResponse();
      await teacherController.updateSection(
        {
          user: teacherUser,
          params: { sectionId: newSection.id },
          body: {
            sectionName: "AI & ML - Section C Updated",
            academicYear: "2027-2028",
          },
        },
        updRes,
      );
      expect(updRes.statusCode).toBe(200);
      const updatedSection = (
        updRes.data as { data: { id: string; sectionName: string; academicYear: string } }
      ).data;
      expect(updatedSection.sectionName).toBe("AI & ML - Section C Updated");
      expect(updatedSection.academicYear).toBe("2027-2028");

      const delRes = createMockResponse();
      await teacherController.deleteSection(
        {
          user: teacherUser,
          params: { sectionId: newSection.id },
          body: {},
        },
        delRes,
      );
      expect(delRes.statusCode).toBe(200);

      const remaining = await db.getSections(teacherUser);
      expect(remaining.some((s) => s.id === newSection.id)).toBe(false);
    });

    it("should manage assignments: create, list, and delete", async () => {
      const createRes = createMockResponse();
      await teacherController.createAssignment(
        {
          user: teacherUser,
          body: {
            title: "Distributed Systems Lab 1",
            subject: "Cloud Architecture",
            description: "Implement Raft consensus algorithm",
            sectionId: baseSection.id,
            deadline: "2026-12-15",
          },
        },
        createRes,
      );
      expect(createRes.statusCode).toBe(201);
      const assignment = (createRes.data as { data: { id: string; title: string } }).data;
      expect(assignment.title).toBe("Distributed Systems Lab 1");

      const listRes = createMockResponse();
      await teacherController.getAssignments(
        {
          user: teacherUser,
          query: { sectionId: baseSection.id },
          body: {},
        },
        listRes,
      );
      expect(listRes.statusCode).toBe(200);
      const assignments = (listRes.data as { data: Array<{ id: string }> }).data;
      expect(assignments.some((a) => a.id === assignment.id)).toBe(true);

      const updAsgRes = createMockResponse();
      await teacherController.updateAssignment(
        {
          user: teacherUser,
          params: { assignmentId: assignment.id },
          body: {
            title: "Distributed Systems Lab 1 (Closed)",
            status: "Closed",
            deadline: "2026-12-22",
          },
        },
        updAsgRes,
      );
      expect(updAsgRes.statusCode).toBe(200);
      const updatedAsg = (
        updAsgRes.data as { data: { title: string; status: string; deadline: string } }
      ).data;
      expect(updatedAsg.title).toBe("Distributed Systems Lab 1 (Closed)");
      expect(updatedAsg.status).toBe("Closed");
      expect(updatedAsg.deadline).toBe("2026-12-22");

      const delRes = createMockResponse();
      await teacherController.deleteAssignment(
        {
          user: teacherUser,
          params: { assignmentId: assignment.id },
          body: {},
        },
        delRes,
      );
      expect(delRes.statusCode).toBe(200);
      expect(
        (await db.getAssignments(teacherUser, baseSection.id)).some((a) => a.id === assignment.id),
      ).toBe(false);
    });

    it("should export and import CSV student marks cleanly", async () => {
      const exportRes = createMockResponse();
      await teacherController.exportCSV(
        {
          user: teacherUser,
          params: { sectionId: baseSection.id },
          body: {},
        },
        exportRes,
      );
      expect(exportRes.statusCode).toBe(200);
      const csvData = (exportRes.data as { data: string }).data;
      expect(csvData).toContain("Roll No");
      expect(csvData).toContain("Student Name");
      expect(csvData).toContain("Total (/80)");

      const sampleCsv = `Roll Number,Student Name,Email
2024-CS-099,Jordan Hayes,jordan.hayes.${testInstId}@example.com`;
      const importRes = createMockResponse();
      await teacherController.importCSV(
        {
          user: teacherUser,
          params: { sectionId: baseSection.id },
          body: { csvContent: sampleCsv },
        },
        importRes,
      );
      expect(importRes.statusCode).toBe(200);
      const student = (await db.getStudents(baseSection.id, teacherUser)).find(
        (s) => s.rollNumber === "2024-CS-099",
      );
      expect(student).toBeDefined();
      expect(student?.name).toBe("Jordan Hayes");
    });

    it("should list and review group proposals and auto-provision project groups via HTTP controller", async () => {
      const proposerEmail = `proposer.${testInstId}@example.com`;
      const proposerUserId = `usr-prop-${testInstId}`;
      await sql`
        INSERT INTO public.users (id, institution_id, email, name, role, email_verified_at, created_at, updated_at)
        VALUES (${proposerUserId}, ${testInstId}, ${proposerEmail}, 'Proposal Student', 'student', NOW(), NOW(), NOW())
      `;
      const proposerStudent = await db.addStudent(
        {
          rollNumber: `2026-GP-${testInstId.slice(-6)}`,
          name: "Proposal Student",
          email: proposerEmail,
          sectionId: baseSection.id,
        },
        teacherUser,
      );
      await sql`UPDATE public.students SET user_id = ${proposerUserId} WHERE id = ${proposerStudent.id}`;

      const proposerSessionUser: User = {
        id: proposerUserId,
        name: "Proposal Student",
        email: proposerEmail,
        role: "student",
        institutionId: testInstId,
        createdAt: new Date().toISOString(),
      };

      const proposeRes = createMockResponse();
      await studentController.proposeProjectGroup(
        {
          user: proposerSessionUser,
          body: {
            proposedGroupName: `Alpha Squad ${testInstId.slice(-4)}`,
            proposedTitle: "Zero-Copy Ledger Sync",
          },
        },
        proposeRes,
      );
      expect(proposeRes.statusCode).toBe(201);
      const createdRequest = (proposeRes.data as { data: { id: string; status: string } }).data;
      expect(createdRequest.status).toBe("Pending");

      const listReqRes = createMockResponse();
      await teacherController.getGroupRequests(
        {
          user: teacherUser,
          query: { sectionId: baseSection.id },
          body: {},
        },
        listReqRes,
      );
      expect(listReqRes.statusCode).toBe(200);
      const listed = (listReqRes.data as { data: Array<{ id: string }> }).data;
      expect(listed.some((r) => r.id === createdRequest.id)).toBe(true);

      const reviewRes = createMockResponse();
      await teacherController.reviewGroupProposal(
        {
          user: teacherUser,
          params: { requestId: createdRequest.id },
          body: { status: "Approved", feedback: "Approved via controller test" },
        },
        reviewRes,
      );
      expect(reviewRes.statusCode).toBe(200);
      const reviewed = (reviewRes.data as { data: { status: string } }).data;
      expect(reviewed.status).toBe("Approved");

      const groups = await db.getProjectGroups(teacherUser, baseSection.id);
      const provisioned = groups.find((g) => g.groupName === `Alpha Squad ${testInstId.slice(-4)}`);
      expect(provisioned).toBeDefined();
      const updatedStudent = (await db.getStudents(baseSection.id, teacherUser)).find(
        (s) => s.id === proposerStudent.id,
      );
      expect(updatedStudent?.projectGroupId).toBe(provisioned?.id);

      // Update group details & project marks, add/remove members, and soft-delete group
      const mateStudent = await db.addStudent(
        {
          rollNumber: `2026-GM-${testInstId.slice(-6)}`,
          name: "Group Mate",
          email: `group.mate.${testInstId}@example.com`,
          sectionId: baseSection.id,
        },
        teacherUser,
      );

      const updGroupRes = createMockResponse();
      await teacherController.updateProjectGroup(
        {
          user: teacherUser,
          params: { groupId: provisioned!.id },
          body: {
            groupName: `Alpha Squad Updated ${testInstId.slice(-4)}`,
            projectTitle: "Zero-Copy Ledger v2",
            guideName: "Dr. Rao",
            projectMarks: 18,
            status: "Completed",
          },
        },
        updGroupRes,
      );
      expect(updGroupRes.statusCode).toBe(200);
      const updatedGroup = (
        updGroupRes.data as { data: { groupName: string; projectMarks: number; status: string } }
      ).data;
      expect(updatedGroup.groupName).toBe(`Alpha Squad Updated ${testInstId.slice(-4)}`);
      expect(updatedGroup.projectMarks).toBe(18);
      expect(updatedGroup.status).toBe("Completed");

      const addMemberRes = createMockResponse();
      await teacherController.addProjectGroupMember(
        {
          user: teacherUser,
          params: { groupId: provisioned!.id },
          body: { studentId: mateStudent.id },
        },
        addMemberRes,
      );
      expect(addMemberRes.statusCode).toBe(200);
      const afterAddGroup = (
        addMemberRes.data as { data: { members: Array<{ studentId: string; role: string }> } }
      ).data;
      expect(afterAddGroup.members.map((m) => m.studentId)).toEqual([
        proposerStudent.id,
        mateStudent.id,
      ]);

      const removeLeaderRes = createMockResponse();
      await teacherController.removeProjectGroupMember(
        {
          user: teacherUser,
          params: { groupId: provisioned!.id, studentId: proposerStudent.id },
          body: {},
        },
        removeLeaderRes,
      );
      expect(removeLeaderRes.statusCode).toBe(200);
      const afterRemoveGroup = (
        removeLeaderRes.data as { data: { members: Array<{ studentId: string; role: string }> } }
      ).data;
      expect(afterRemoveGroup.members).toEqual([
        expect.objectContaining({ studentId: mateStudent.id, role: "Leader" }),
      ]);

      const delGroupRes = createMockResponse();
      await teacherController.deleteProjectGroup(
        {
          user: teacherUser,
          params: { groupId: provisioned!.id },
          body: {},
        },
        delGroupRes,
      );
      expect(delGroupRes.statusCode).toBe(200);
      expect(
        (await db.getProjectGroups(teacherUser, baseSection.id)).some(
          (g) => g.id === provisioned!.id,
        ),
      ).toBe(false);
      const mateAfterGroupDelete = (await db.getStudents(baseSection.id, teacherUser)).find(
        (s) => s.id === mateStudent.id,
      );
      expect(mateAfterGroupDelete?.projectGroupId).toBeUndefined();
    }, 30000);

    it("returns scoped teacher activity logs and forbids students (403)", async () => {
      // Teacher receives scoped activity logs from prior operations in this institution
      const teacherActRes = createMockResponse();
      await teacherController.getActivity(
        { user: teacherUser, query: { limit: "20" }, body: {} },
        teacherActRes,
      );
      expect(teacherActRes.statusCode).toBe(200);
      const logs = (
        teacherActRes.data as {
          data: Array<{
            id: string;
            institutionId: string;
            action: string;
            description: string;
            type: string;
            timestamp: string;
          }>;
        }
      ).data;
      expect(Array.isArray(logs)).toBe(true);
      expect(logs.length).toBeGreaterThan(0);
      for (const log of logs) {
        expect(log.institutionId).toBe(testInstId);
      }

      // Students are denied (403) by both service/controller and route middleware
      const studentActRes = createMockResponse();
      await teacherController.getActivity(
        { user: studentUser, query: {}, body: {} },
        studentActRes,
      );
      expect(studentActRes.statusCode).toBe(403);

      const { apiRoutes } = await import("../../src/routes/index");
      const activityRoute = apiRoutes.find(
        (r) => r.method === "GET" && r.path === "/api/teacher/activity",
      );
      expect(activityRoute).toBeDefined();
      expect(activityRoute?.middlewares?.length).toBe(2);
    });
  });

  describe("Student Portal & Read-Only Protection", () => {
    it("should retrieve student personal dashboard and verified read-only marks", async () => {
      const dashRes = createMockResponse();
      await studentController.getDashboard({ user: studentUser, body: {} }, dashRes);
      expect(dashRes.statusCode).toBe(200);
      const dashData = (dashRes.data as { data: { student: { name: string } } }).data;
      expect(dashData.student.name).toBe("Fixture Student");

      const marksRes = createMockResponse();
      await studentController.getMarks({ user: studentUser, body: {} }, marksRes);
      expect(marksRes.statusCode).toBe(200);
      const marks = (marksRes.data as { data: { internalMarks: number; labRecordMarks: number } })
        .data;
      expect(marks.internalMarks).toBeGreaterThanOrEqual(0);
      expect(marks.internalMarks).toBeLessThanOrEqual(20);
    });

    it("should prevent students from modifying marks (RBAC assertion)", () => {
      expect(can(studentUser, "update:marks", "marks")).toBe(false);
      expect(can(studentUser, "create:section", "section")).toBe(false);
      expect(can(studentUser, "delete:student", "student")).toBe(false);
    });

    it("returns generic 500 error message on unexpected controller failure", async () => {
      const res = createMockResponse();
      const origGetDashboard = await import("../../src/modules/academic/student.service");
      const spy = vi
        .spyOn(origGetDashboard, "getStudentDashboardData")
        .mockRejectedValueOnce(new Error("SENSITIVE_DB_CONNECTION_STRING_LEAK"));
      try {
        await studentController.getDashboard({ user: studentUser, body: {} }, res);
        expect(res.statusCode).toBe(500);
        expect((res.data as { error: string }).error).toBe("Internal server error");
      } finally {
        spy.mockRestore();
      }
    });
  });
});

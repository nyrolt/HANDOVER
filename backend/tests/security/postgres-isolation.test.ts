import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app } from "../../src/app";
import { serverConfig } from "../../src/config/env";
import { getSupabaseAdmin, sql } from "../../src/config/database";
import { generateSessionToken, hashSessionToken } from "../../src/modules/auth/auth.service";
import { db } from "../../src/modules/academic/db";

interface RowCountSnapshot {
  institutions: number;
  users: number;
  user_sessions: number;
  sections: number;
  students: number;
  marks: number;
  assignments: number;
  project_groups: number;
  group_requests: number;
  announcements: number;
  activity_logs: number;
  notifications: number;
}

async function getRowCounts(): Promise<RowCountSnapshot> {
  const [counts] = await sql<RowCountSnapshot[]>`
    SELECT
      (SELECT COUNT(*)::int FROM public.institutions) AS institutions,
      (SELECT COUNT(*)::int FROM public.users) AS users,
      (SELECT COUNT(*)::int FROM public.user_sessions) AS user_sessions,
      (SELECT COUNT(*)::int FROM public.sections) AS sections,
      (SELECT COUNT(*)::int FROM public.students) AS students,
      (SELECT COUNT(*)::int FROM public.marks) AS marks,
      (SELECT COUNT(*)::int FROM public.assignments) AS assignments,
      (SELECT COUNT(*)::int FROM public.project_groups) AS project_groups,
      (SELECT COUNT(*)::int FROM public.group_requests) AS group_requests,
      (SELECT COUNT(*)::int FROM public.announcements) AS announcements,
      (SELECT COUNT(*)::int FROM public.activity_logs) AS activity_logs,
      (SELECT COUNT(*)::int FROM public.notifications) AS notifications
  `;
  return counts!;
}

async function createSessionCookieHeader(
  userId: string,
  authUserId: string,
): Promise<{
  cookieHeader: string;
  csrfToken: string;
  tokenHash: string;
}> {
  const rawToken = generateSessionToken();
  const tokenHash = hashSessionToken(rawToken);
  const csrfToken = crypto.randomBytes(24).toString("base64url");
  const sessionId = `sess_iso_${crypto.randomUUID()}`;
  const expiresAt = new Date(Date.now() + 3600_000).toISOString();

  await sql`
    INSERT INTO public.user_sessions (id, user_id, auth_user_id, token_hash, expires_at, created_at)
    VALUES (${sessionId}, ${userId}, ${authUserId}::uuid, ${tokenHash}, ${expiresAt}::timestamptz, NOW())
  `;

  return {
    cookieHeader: `handover_session=${encodeURIComponent(rawToken)}; handover_csrf=${encodeURIComponent(csrfToken)}`,
    csrfToken,
    tokenHash,
  };
}

describe(
  "Commit 3: Pure Postgres Multi-Tenant Isolation, Ownership, Soft Delete & Validation",
  { timeout: 15000 },
  () => {
    let server: http.Server;
    let baseUrl = "";
    const allowedOrigin = serverConfig.corsOrigins[0] || "http://localhost:5173";

    let initialCounts: RowCountSnapshot;
    const createdAuthIds: string[] = [];
    const createdInstIds: string[] = [];

    const runId = crypto.randomUUID().slice(0, 8);
    const instA = `inst-iso-a-${runId}`;
    const instB = `inst-iso-b-${runId}`;

    const teacherAId = `usr-iso-ta-${runId}`;
    const teacherBId = `usr-iso-tb-${runId}`;
    const studentAId = `usr-iso-sa-${runId}`;
    const studentBId = `usr-iso-sb-${runId}`;
    const adminBId = `usr-iso-ab-${runId}`;

    let teacherACookie = "";
    let teacherACsrf = "";
    let teacherBCookie = "";
    let teacherBCsrf = "";
    let studentACookie = "";
    let studentACsrf = "";
    let studentBCookie = "";
    let adminBCookie = "";
    let adminBCsrf = "";

    let secAId = "";
    let secBId = "";
    let studAProfileId = "";
    let studBProfileId = "";
    let asgAId = "";

    async function createVerifiedUserFixture(params: {
      id: string;
      instId: string;
      email: string;
      name: string;
      role: "teacher" | "student" | "admin";
    }) {
      const admin = getSupabaseAdmin();
      const { data, error } = await admin.auth.admin.createUser({
        email: params.email,
        password: `IsoTest!${crypto.randomUUID()}`,
        email_confirm: true,
        user_metadata: { name: params.name },
      });
      if (error || !data.user) {
        throw new Error(`Failed creating test auth user: ${error?.message}`);
      }
      const authId = data.user.id;
      createdAuthIds.push(authId);

      await sql`
      INSERT INTO public.users (
        id, institution_id, email, name, role, auth_user_id, email_verified_at, created_at, updated_at
      )
      VALUES (
        ${params.id}, ${params.instId}, ${params.email}, ${params.name}, ${params.role},
        ${authId}::uuid, NOW(), NOW(), NOW()
      )
    `;

      return createSessionCookieHeader(params.id, authId);
    }

    beforeAll(async () => {
      initialCounts = await getRowCounts();

      createdInstIds.push(instA, instB);
      await sql`
      INSERT INTO public.institutions (id, name, code, created_at, updated_at)
      VALUES
        (${instA}, 'Isolation Test Inst A', 'ISO-A', NOW(), NOW()),
        (${instB}, 'Isolation Test Inst B', 'ISO-B', NOW(), NOW())
    `;

      const sTA = await createVerifiedUserFixture({
        id: teacherAId,
        instId: instA,
        email: `teacher.a.${runId}@example.com`,
        name: "Teacher A",
        role: "teacher",
      });
      teacherACookie = sTA.cookieHeader;
      teacherACsrf = sTA.csrfToken;

      const sTB = await createVerifiedUserFixture({
        id: teacherBId,
        instId: instA,
        email: `teacher.b.${runId}@example.com`,
        name: "Teacher B",
        role: "teacher",
      });
      teacherBCookie = sTB.cookieHeader;
      teacherBCsrf = sTB.csrfToken;

      const sSA = await createVerifiedUserFixture({
        id: studentAId,
        instId: instA,
        email: `student.a.${runId}@example.com`,
        name: "Student A",
        role: "student",
      });
      studentACookie = sSA.cookieHeader;
      studentACsrf = sSA.csrfToken;

      const sSB = await createVerifiedUserFixture({
        id: studentBId,
        instId: instA,
        email: `student.b.${runId}@example.com`,
        name: "Student B",
        role: "student",
      });
      studentBCookie = sSB.cookieHeader;

      const sAB = await createVerifiedUserFixture({
        id: adminBId,
        instId: instB,
        email: `admin.b.${runId}@example.com`,
        name: "Admin B",
        role: "admin",
      });
      adminBCookie = sAB.cookieHeader;
      adminBCsrf = sAB.csrfToken;

      // Seed Section A (Teacher A) & Section B (Teacher B) in Institution A
      const secA = await db.createSection(
        { sectionName: "Iso Sec A", courseName: "CS", academicYear: "2026-2027" },
        {
          id: teacherAId,
          name: "Teacher A",
          email: `teacher.a.${runId}@example.com`,
          role: "teacher",
          institutionId: instA,
          createdAt: "",
        },
      );
      secAId = secA.id;

      const secB = await db.createSection(
        { sectionName: "Iso Sec B", courseName: "CS", academicYear: "2026-2027" },
        {
          id: teacherBId,
          name: "Teacher B",
          email: `teacher.b.${runId}@example.com`,
          role: "teacher",
          institutionId: instA,
          createdAt: "",
        },
      );
      secBId = secB.id;

      const studA = await db.addStudent(
        {
          name: "Student A",
          email: `student.a.${runId}@example.com`,
          rollNumber: "ISO-A-001",
          sectionId: secAId,
        },
        {
          id: teacherAId,
          name: "Teacher A",
          email: `teacher.a.${runId}@example.com`,
          role: "teacher",
          institutionId: instA,
          createdAt: "",
        },
      );
      studAProfileId = studA.id;
      await sql`UPDATE public.students SET user_id = ${studentAId} WHERE id = ${studAProfileId}`;

      const studB = await db.addStudent(
        {
          name: "Student B",
          email: `student.b.${runId}@example.com`,
          rollNumber: "ISO-B-001",
          sectionId: secBId,
        },
        {
          id: teacherBId,
          name: "Teacher B",
          email: `teacher.b.${runId}@example.com`,
          role: "teacher",
          institutionId: instA,
          createdAt: "",
        },
      );
      studBProfileId = studB.id;
      await sql`UPDATE public.students SET user_id = ${studentBId} WHERE id = ${studBProfileId}`;

      const asgA = await db.createAssignment(
        {
          title: "Sec A Assignment",
          subject: "CS",
          description: "Lab 1",
          sectionId: secAId,
          deadline: "2026-12-20",
        },
        {
          id: teacherAId,
          name: "Teacher A",
          email: `teacher.a.${runId}@example.com`,
          role: "teacher",
          institutionId: instA,
          createdAt: "",
        },
      );
      asgAId = asgA.id;

      await new Promise<void>((resolve) => {
        server = app.listen(0, "127.0.0.1", () => {
          const addr = server.address();
          if (addr && typeof addr === "object") {
            baseUrl = `http://127.0.0.1:${addr.port}`;
          }
          resolve();
        });
      });
    }, 30000);

    afterAll(async () => {
      try {
        for (const instId of createdInstIds) {
          await sql`DELETE FROM public.activity_logs WHERE institution_id = ${instId}`.catch(
            () => {},
          );
          await sql`DELETE FROM public.institutions WHERE id = ${instId}`.catch(() => {});
        }
        const admin = getSupabaseAdmin();
        for (const authId of createdAuthIds) {
          await admin.auth.admin.deleteUser(authId).catch(() => {});
        }
      } finally {
        if (server) {
          await new Promise<void>((resolve) => server.close(() => resolve()));
        }
      }

      // Confirm row counts match pre-test baseline (zero leftover test rows & seeded data untouched)
      const afterCounts = await getRowCounts();
      expect(afterCounts).toEqual(initialCounts);

      const [seedTeacher] = await sql<Array<{ id: string }>>`
      SELECT id FROM public.users WHERE id = 'usr-seed-teacher-1' AND deleted_at IS NULL
    `;
      const [seedStudent] = await sql<Array<{ id: string; user_id: string }>>`
      SELECT id, user_id FROM public.students WHERE id = 'stud-seed-1' AND deleted_at IS NULL
    `;
      expect(seedTeacher?.id).toBe("usr-seed-teacher-1");
      expect(seedStudent?.id).toBe("stud-seed-1");
      expect(seedStudent?.user_id).toBe("usr-seed-student-1");
    }, 30000);

    it("ensures no runtime JSON store exists or is imported in backend/server", () => {
      expect(fs.existsSync(path.resolve(__dirname, "../../data/handover-store.json"))).toBe(false);
      const dbSource = fs.readFileSync(
        path.resolve(__dirname, "../../src/modules/academic/db.ts"),
        "utf-8",
      );
      expect(dbSource).not.toContain("handover-store.json");
      expect(dbSource).not.toContain("localStorage");
    });

    it("prevents Teacher B in the same institution from reading or modifying Teacher A's section, students, marks, assignments, or groups", async () => {
      // Teacher B lists sections -> must NOT see Sec A
      const listSecB = await fetch(`${baseUrl}/api/teacher/sections`, {
        headers: { Cookie: teacherBCookie },
      });
      expect(listSecB.status).toBe(200);
      const listBody = (await listSecB.json()) as { data: Array<{ id: string }> };
      expect(listBody.data.some((s) => s.id === secAId)).toBe(false);
      expect(listBody.data.some((s) => s.id === secBId)).toBe(true);

      // Teacher B reads Sec A students -> 403
      const readStudents = await fetch(`${baseUrl}/api/teacher/sections/${secAId}/students`, {
        headers: { Cookie: teacherBCookie },
      });
      expect(readStudents.status).toBe(403);

      // Teacher B reads Sec A marks -> 403
      const readMarks = await fetch(`${baseUrl}/api/marks/section/${secAId}`, {
        headers: { Cookie: teacherBCookie },
      });
      expect(readMarks.status).toBe(403);

      // Teacher B updates Student A marks -> 403
      const writeMarks = await fetch(`${baseUrl}/api/marks/update`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherBCsrf,
          Cookie: teacherBCookie,
        },
        body: JSON.stringify({ studentId: studAProfileId, marks: { internalMarks: 15 } }),
      });
      expect(writeMarks.status).toBe(403);

      // Teacher B updates or deletes Student A -> 403
      const updStud = await fetch(`${baseUrl}/api/teacher/students/${studAProfileId}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherBCsrf,
          Cookie: teacherBCookie,
        },
        body: JSON.stringify({ name: "Hijacked" }),
      });
      expect(updStud.status).toBe(403);

      // Teacher B tries to create assignment or announcement or delete Sec A -> 403
      const createAsg = await fetch(`${baseUrl}/api/teacher/assignments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherBCsrf,
          Cookie: teacherBCookie,
        },
        body: JSON.stringify({
          title: "Cross-teacher",
          subject: "CS",
          description: "Unauthorized",
          sectionId: secAId,
          deadline: "2026-12-25",
        }),
      });
      expect(createAsg.status).toBe(403);

      const delSecA = await fetch(`${baseUrl}/api/teacher/sections/${secAId}`, {
        method: "DELETE",
        headers: {
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherBCsrf,
          Cookie: teacherBCookie,
        },
      });
      expect(delSecA.status).toBe(403);
    });

    it("limits admin access strictly to their own institution", async () => {
      const crossInstSec = await fetch(`${baseUrl}/api/teacher/sections/${secAId}/students`, {
        headers: { Cookie: adminBCookie },
      });
      expect(crossInstSec.status).toBe(403);

      const crossInstMarks = await fetch(`${baseUrl}/api/marks/update`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": adminBCsrf,
          Cookie: adminBCookie,
        },
        body: JSON.stringify({ studentId: studAProfileId, marks: { internalMarks: 10 } }),
      });
      expect(crossInstMarks.status).toBe(403);
    });

    it("prevents Student B from reading/submitting to Section A or accessing Student A data", async () => {
      const dashA = await fetch(`${baseUrl}/api/student/assignments`, {
        headers: { Cookie: studentBCookie },
      });
      expect(dashA.status).toBe(200);
      const asgBody = (await dashA.json()) as { data: Array<{ id: string }> };
      expect(asgBody.data.some((a) => a.id === asgAId)).toBe(false);

      // Student B cannot submit to Sec A's assignment
      const submitCross = await fetch(`${baseUrl}/api/submissions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": studentBCookie.split("handover_csrf=")[1]!,
          Cookie: studentBCookie,
        },
        body: JSON.stringify({
          assignmentId: asgAId,
          filename: "report.txt",
          fileBase64: Buffer.from("Cross section attempt payload text content").toString("base64"),
        }),
      });
      expect(submitCross.status).toBe(403);
    });

    it("enforces same-section membership on project group creation and proposals", async () => {
      // Teacher A tries to add Student B (from Section B) into Section A group -> 400
      const crossGrp = await fetch(`${baseUrl}/api/teacher/projects/groups`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherACsrf,
          Cookie: teacherACookie,
        },
        body: JSON.stringify({
          groupName: "Cross Section Group",
          projectTitle: "Invalid Team",
          sectionId: secAId,
          memberStudentIds: [studAProfileId, studBProfileId],
        }),
      });
      expect(crossGrp.status).toBe(400);

      // Student A proposes group with partner Student B (from Section B) -> 400
      const crossProposal = await fetch(`${baseUrl}/api/student/propose-group`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": studentACsrf,
          Cookie: studentACookie,
        },
        body: JSON.stringify({
          proposedGroupName: "Invalid Cross Team",
          proposedTitle: "Invalid Cross Project",
          partnerStudentIds: [studBProfileId],
        }),
      });
      expect(crossProposal.status).toBe(400);
    });

    it("prevents linked student email hijacking and revokes access when a student is soft-deleted", async () => {
      // Attempt to change linked Student A's email -> 409 Conflict
      const emailChangeRes = await fetch(`${baseUrl}/api/teacher/students/${studAProfileId}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherACsrf,
          Cookie: teacherACookie,
        },
        body: JSON.stringify({ email: `hijacked.${runId}@example.com` }),
      });
      expect(emailChangeRes.status).toBe(409);

      // Valid name update still succeeds
      const validUpdateRes = await fetch(`${baseUrl}/api/teacher/students/${studAProfileId}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherACsrf,
          Cookie: teacherACookie,
        },
        body: JSON.stringify({ name: "Student A Renamed" }),
      });
      expect(validUpdateRes.status).toBe(200);

      // Create & soft-delete a temporary student, confirm access loss & roll-number reuse
      const tempAuthUser = await createVerifiedUserFixture({
        id: `usr-iso-del-${runId}`,
        instId: instA,
        email: `temp.del.${runId}@example.com`,
        name: "Temp Student",
        role: "student",
      });

      const addTemp = await fetch(`${baseUrl}/api/teacher/students`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherACsrf,
          Cookie: teacherACookie,
        },
        body: JSON.stringify({
          name: "Temp Student",
          email: `temp.del.${runId}@example.com`,
          rollNumber: "REUSE-001",
          sectionId: secAId,
        }),
      });
      expect(addTemp.status).toBe(201);
      const addedTempBody = (await addTemp.json()) as { data: { id: string } };
      await sql`UPDATE public.students SET user_id = ${`usr-iso-del-${runId}`} WHERE id = ${addedTempBody.data.id}`;

      const beforeDelDash = await fetch(`${baseUrl}/api/student/dashboard`, {
        headers: { Cookie: tempAuthUser.cookieHeader },
      });
      expect(beforeDelDash.status).toBe(200);

      // Soft-delete student
      const delRes = await fetch(`${baseUrl}/api/teacher/students/${addedTempBody.data.id}`, {
        method: "DELETE",
        headers: {
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherACsrf,
          Cookie: teacherACookie,
        },
      });
      expect(delRes.status).toBe(200);

      // Soft-deleted student immediately loses access
      const afterDelDash = await fetch(`${baseUrl}/api/student/dashboard`, {
        headers: { Cookie: tempAuthUser.cookieHeader },
      });
      expect(afterDelDash.status).toBe(404);

      // Partial unique index allows re-adding same roll number after soft-delete
      const reAdd = await fetch(`${baseUrl}/api/teacher/students`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherACsrf,
          Cookie: teacherACookie,
        },
        body: JSON.stringify({
          name: "Reenrolled Student",
          email: `reenroll.${runId}@example.com`,
          rollNumber: "REUSE-001",
          sectionId: secAId,
        }),
      });
      expect(reAdd.status).toBe(201);
    }, 15000);

    it("rejects out-of-range marks, unallowlisted fields, and rolls back failed bulk transactions atomically", async () => {
      const outOfRange = await fetch(`${baseUrl}/api/marks/update`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherACsrf,
          Cookie: teacherACookie,
        },
        body: JSON.stringify({ studentId: studAProfileId, marks: { internalMarks: 21 } }),
      });
      expect(outOfRange.status).toBe(400);

      const extraField = await fetch(`${baseUrl}/api/marks/update`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherACsrf,
          Cookie: teacherACookie,
        },
        body: JSON.stringify({
          studentId: studAProfileId,
          marks: { internalMarks: 12, maxTotal: 999 },
        }),
      });
      expect(extraField.status).toBe(400);

      // Atomic bulk update rollback: 1 valid owned student + 1 forbidden Student B -> NEITHER persists
      const bulkFail = await fetch(`${baseUrl}/api/marks/bulk`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherACsrf,
          Cookie: teacherACookie,
        },
        body: JSON.stringify({
          updates: [
            { studentId: studAProfileId, marks: { internalMarks: 19 } },
            { studentId: studBProfileId, marks: { internalMarks: 19 } },
          ],
        }),
      });
      expect(bulkFail.status).toBe(403);

      const checkMarksA = await sql<Array<{ internal_marks: string }>>`
      SELECT internal_marks FROM public.marks WHERE student_id = ${studAProfileId}
    `;
      expect(Number(checkMarksA[0]?.internal_marks)).toBe(0);
    });

    it("enforces CSRF, ownership, allowlists, same-section membership, and transactional unlinking on section, assignment, group, and member editing/deletion", async () => {
      const teacherAUser = {
        id: teacherAId,
        name: "Teacher A",
        email: `teacher.a.${runId}@example.com`,
        role: "teacher" as const,
        institutionId: instA,
        createdAt: "",
      };

      const ownedExtraSec = await db.createSection(
        { sectionName: "Iso Sec A2", courseName: "CS", academicYear: "2026-2027" },
        teacherAUser,
      );
      const studA2 = await db.addStudent(
        {
          name: "Student A2",
          email: `student.a2.${runId}@example.com`,
          rollNumber: "ISO-A-002",
          sectionId: secAId,
        },
        teacherAUser,
      );
      const studASoftDel = await db.addStudent(
        {
          name: "Student A Deleted",
          email: `student.adel.${runId}@example.com`,
          rollNumber: "ISO-A-DEL",
          sectionId: secAId,
        },
        teacherAUser,
      );
      await db.deleteStudent(studASoftDel.id, teacherAUser);

      const groupA1Res = await fetch(`${baseUrl}/api/teacher/projects/groups`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherACsrf,
          Cookie: teacherACookie,
        },
        body: JSON.stringify({
          groupName: "Iso Team A1",
          projectTitle: "Secure Compiler",
          guideName: "Prof. Nair",
          sectionId: secAId,
          memberStudentIds: [studAProfileId],
        }),
      });
      expect(groupA1Res.status).toBe(201);
      const groupA1Id = ((await groupA1Res.json()) as { data: { id: string } }).data.id;

      const groupA2Res = await fetch(`${baseUrl}/api/teacher/projects/groups`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherACsrf,
          Cookie: teacherACookie,
        },
        body: JSON.stringify({
          groupName: "Iso Team A2",
          projectTitle: "Distributed KV",
          sectionId: secAId,
          memberStudentIds: [studA2.id],
        }),
      });
      expect(groupA2Res.status).toBe(201);
      const groupA2Id = ((await groupA2Res.json()) as { data: { id: string } }).data.id;

      // 1. CSRF enforcement (403 without X-CSRF-Token)
      const noCsrfChecks = [
        fetch(`${baseUrl}/api/teacher/sections/${ownedExtraSec.id}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Origin: allowedOrigin,
            Cookie: teacherACookie,
          },
          body: JSON.stringify({ sectionName: "No CSRF" }),
        }),
        fetch(`${baseUrl}/api/teacher/assignments/${asgAId}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Origin: allowedOrigin,
            Cookie: teacherACookie,
          },
          body: JSON.stringify({ title: "No CSRF" }),
        }),
        fetch(`${baseUrl}/api/teacher/projects/groups/${groupA1Id}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Origin: allowedOrigin,
            Cookie: teacherACookie,
          },
          body: JSON.stringify({ projectMarks: 15 }),
        }),
        fetch(`${baseUrl}/api/teacher/projects/groups/${groupA1Id}/members`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: allowedOrigin,
            Cookie: teacherACookie,
          },
          body: JSON.stringify({ studentId: studA2.id }),
        }),
        fetch(`${baseUrl}/api/teacher/projects/groups/${groupA1Id}/members/${studAProfileId}`, {
          method: "DELETE",
          headers: { Origin: allowedOrigin, Cookie: teacherACookie },
        }),
        fetch(`${baseUrl}/api/teacher/projects/groups/${groupA1Id}`, {
          method: "DELETE",
          headers: { Origin: allowedOrigin, Cookie: teacherACookie },
        }),
      ];
      for (const res of await Promise.all(noCsrfChecks)) {
        expect(res.status).toBe(403);
      }

      // 2. Student RBAC denial (403)
      const studentDeniedChecks = [
        fetch(`${baseUrl}/api/teacher/sections/${secAId}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Origin: allowedOrigin,
            "X-CSRF-Token": studentACsrf,
            Cookie: studentACookie,
          },
          body: JSON.stringify({ sectionName: "Student Hack" }),
        }),
        fetch(`${baseUrl}/api/teacher/assignments/${asgAId}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Origin: allowedOrigin,
            "X-CSRF-Token": studentACsrf,
            Cookie: studentACookie,
          },
          body: JSON.stringify({ title: "Student Hack" }),
        }),
        fetch(`${baseUrl}/api/teacher/projects/groups/${groupA1Id}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Origin: allowedOrigin,
            "X-CSRF-Token": studentACsrf,
            Cookie: studentACookie,
          },
          body: JSON.stringify({ projectMarks: 20 }),
        }),
        fetch(`${baseUrl}/api/teacher/projects/groups/${groupA1Id}/members`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: allowedOrigin,
            "X-CSRF-Token": studentACsrf,
            Cookie: studentACookie,
          },
          body: JSON.stringify({ studentId: studA2.id }),
        }),
        fetch(`${baseUrl}/api/teacher/projects/groups/${groupA1Id}/members/${studAProfileId}`, {
          method: "DELETE",
          headers: {
            Origin: allowedOrigin,
            "X-CSRF-Token": studentACsrf,
            Cookie: studentACookie,
          },
        }),
        fetch(`${baseUrl}/api/teacher/projects/groups/${groupA1Id}`, {
          method: "DELETE",
          headers: {
            Origin: allowedOrigin,
            "X-CSRF-Token": studentACsrf,
            Cookie: studentACookie,
          },
        }),
      ];
      for (const res of await Promise.all(studentDeniedChecks)) {
        expect(res.status).toBe(403);
      }

      // 3. Cross-teacher ownership checks (403)
      const crossTeacherChecks = [
        fetch(`${baseUrl}/api/teacher/sections/${secAId}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Origin: allowedOrigin,
            "X-CSRF-Token": teacherBCsrf,
            Cookie: teacherBCookie,
          },
          body: JSON.stringify({ sectionName: "Hijacked Section" }),
        }),
        fetch(`${baseUrl}/api/teacher/assignments/${asgAId}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Origin: allowedOrigin,
            "X-CSRF-Token": teacherBCsrf,
            Cookie: teacherBCookie,
          },
          body: JSON.stringify({ title: "Hijacked Assignment" }),
        }),
        // Teacher A cannot reassign their own assignment into Teacher B's unowned section
        fetch(`${baseUrl}/api/teacher/assignments/${asgAId}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Origin: allowedOrigin,
            "X-CSRF-Token": teacherACsrf,
            Cookie: teacherACookie,
          },
          body: JSON.stringify({ sectionId: secBId }),
        }),
        fetch(`${baseUrl}/api/teacher/projects/groups/${groupA1Id}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Origin: allowedOrigin,
            "X-CSRF-Token": teacherBCsrf,
            Cookie: teacherBCookie,
          },
          body: JSON.stringify({ projectMarks: 19 }),
        }),
        fetch(`${baseUrl}/api/teacher/projects/groups/${groupA1Id}/members`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: allowedOrigin,
            "X-CSRF-Token": teacherBCsrf,
            Cookie: teacherBCookie,
          },
          body: JSON.stringify({ studentId: studA2.id }),
        }),
        fetch(`${baseUrl}/api/teacher/projects/groups/${groupA1Id}/members/${studAProfileId}`, {
          method: "DELETE",
          headers: {
            Origin: allowedOrigin,
            "X-CSRF-Token": teacherBCsrf,
            Cookie: teacherBCookie,
          },
        }),
        fetch(`${baseUrl}/api/teacher/projects/groups/${groupA1Id}`, {
          method: "DELETE",
          headers: {
            Origin: allowedOrigin,
            "X-CSRF-Token": teacherBCsrf,
            Cookie: teacherBCookie,
          },
        }),
      ];
      for (const res of await Promise.all(crossTeacherChecks)) {
        expect(res.status).toBe(403);
      }

      // 4. Strict field allowlists & bounds validation (400)
      const badSecField = await fetch(`${baseUrl}/api/teacher/sections/${ownedExtraSec.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherACsrf,
          Cookie: teacherACookie,
        },
        body: JSON.stringify({ sectionName: "Valid", institutionId: instB }),
      });
      expect(badSecField.status).toBe(400);

      const badAsgField = await fetch(`${baseUrl}/api/teacher/assignments/${asgAId}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherACsrf,
          Cookie: teacherACookie,
        },
        body: JSON.stringify({ createdBy: teacherBId }),
      });
      expect(badAsgField.status).toBe(400);

      const badGroupMarks = await fetch(`${baseUrl}/api/teacher/projects/groups/${groupA1Id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherACsrf,
          Cookie: teacherACookie,
        },
        body: JSON.stringify({ projectMarks: 21 }),
      });
      expect(badGroupMarks.status).toBe(400);

      const badGroupField = await fetch(`${baseUrl}/api/teacher/projects/groups/${groupA1Id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherACsrf,
          Cookie: teacherACookie,
        },
        body: JSON.stringify({ projectMarks: 15, approvedBy: teacherBId }),
      });
      expect(badGroupField.status).toBe(400);

      // 5. Same-section & conflict validation on group member operations
      const crossSecMemberRes = await fetch(
        `${baseUrl}/api/teacher/projects/groups/${groupA1Id}/members`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: allowedOrigin,
            "X-CSRF-Token": teacherACsrf,
            Cookie: teacherACookie,
          },
          body: JSON.stringify({ studentId: studBProfileId }),
        },
      );
      expect(crossSecMemberRes.status).toBe(400);

      const softDelMemberRes = await fetch(
        `${baseUrl}/api/teacher/projects/groups/${groupA1Id}/members`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: allowedOrigin,
            "X-CSRF-Token": teacherACsrf,
            Cookie: teacherACookie,
          },
          body: JSON.stringify({ studentId: studASoftDel.id }),
        },
      );
      expect(softDelMemberRes.status).toBe(400);

      const otherGroupConflictRes = await fetch(
        `${baseUrl}/api/teacher/projects/groups/${groupA1Id}/members`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: allowedOrigin,
            "X-CSRF-Token": teacherACsrf,
            Cookie: teacherACookie,
          },
          body: JSON.stringify({ studentId: studA2.id }),
        },
      );
      expect(otherGroupConflictRes.status).toBe(409);

      // 6. Happy-path HTTP edit + member transfer + soft-delete with transactional unlinking
      const updSecOk = await fetch(`${baseUrl}/api/teacher/sections/${ownedExtraSec.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherACsrf,
          Cookie: teacherACookie,
        },
        body: JSON.stringify({ sectionName: "Iso Sec A2 Edited", academicYear: "2027-2028" }),
      });
      expect(updSecOk.status).toBe(200);

      const updAsgOk = await fetch(`${baseUrl}/api/teacher/assignments/${asgAId}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherACsrf,
          Cookie: teacherACookie,
        },
        body: JSON.stringify({
          title: "Sec A Assignment Edited",
          sectionId: ownedExtraSec.id,
          status: "Closed",
        }),
      });
      expect(updAsgOk.status).toBe(200);

      // Remove studA2 from groupA2, add to groupA1, update groupA1, then delete groupA1
      const removeFromA2 = await fetch(
        `${baseUrl}/api/teacher/projects/groups/${groupA2Id}/members/${studA2.id}`,
        {
          method: "DELETE",
          headers: {
            Origin: allowedOrigin,
            "X-CSRF-Token": teacherACsrf,
            Cookie: teacherACookie,
          },
        },
      );
      expect(removeFromA2.status).toBe(200);

      const addToA1 = await fetch(`${baseUrl}/api/teacher/projects/groups/${groupA1Id}/members`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherACsrf,
          Cookie: teacherACookie,
        },
        body: JSON.stringify({ studentId: studA2.id }),
      });
      expect(addToA1.status).toBe(200);

      const updGroupOk = await fetch(`${baseUrl}/api/teacher/projects/groups/${groupA1Id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherACsrf,
          Cookie: teacherACookie,
        },
        body: JSON.stringify({ projectMarks: 17, status: "Completed" }),
      });
      expect(updGroupOk.status).toBe(200);

      const delGroupOk = await fetch(`${baseUrl}/api/teacher/projects/groups/${groupA1Id}`, {
        method: "DELETE",
        headers: {
          Origin: allowedOrigin,
          "X-CSRF-Token": teacherACsrf,
          Cookie: teacherACookie,
        },
      });
      expect(delGroupOk.status).toBe(200);

      const [deletedGrpRow] = await sql<Array<{ deleted_at: string | null }>>`
      SELECT deleted_at FROM public.project_groups WHERE id = ${groupA1Id}
    `;
      expect(deletedGrpRow?.deleted_at).not.toBeNull();

      const unlinkedStudents = await sql<Array<{ id: string; project_group_id: string | null }>>`
      SELECT id, project_group_id FROM public.students WHERE id IN (${studAProfileId}, ${studA2.id})
    `;
      expect(unlinkedStudents.every((row) => row.project_group_id === null)).toBe(true);
    }, 30000);
  },
);

import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "../../src/config/database";
import type { User } from "@handover/shared";
import { db } from "../../src/modules/academic/db";
import { getStudentDashboardData } from "../../src/modules/academic/student.service";
import { computeGrade, parseAndImportCSV } from "../../src/modules/academic/teacher.service";

describe(
  "College Management System - Postgres Database & Business Logic",
  { timeout: 15000 },
  () => {
    const testInstId = `inst-test-cs-${crypto.randomUUID().slice(0, 8)}`;
    const teacherId = `usr-test-cs-t-${crypto.randomUUID().slice(0, 8)}`;
    const studentUserId = `usr-test-cs-s-${crypto.randomUUID().slice(0, 8)}`;

    const teacherActor: User = {
      id: teacherId,
      name: "Test Faculty",
      email: `faculty.${testInstId}@example.com`,
      role: "teacher",
      institutionId: testInstId,
      createdAt: new Date().toISOString(),
    };

    const studentActor: User = {
      id: studentUserId,
      name: "Alice Walker",
      email: `alice.${testInstId}@example.com`,
      role: "student",
      institutionId: testInstId,
      createdAt: new Date().toISOString(),
    };

    beforeAll(async () => {
      await sql`
      INSERT INTO public.institutions (id, name, code, created_at, updated_at)
      VALUES (${testInstId}, 'Test CS Institution', 'TEST-CS', NOW(), NOW())
    `;
      await sql`
      INSERT INTO public.users (id, institution_id, email, name, role, department, email_verified_at, created_at, updated_at)
      VALUES
        (${teacherId}, ${testInstId}, ${teacherActor.email}, ${teacherActor.name}, 'teacher', 'Computer Science', NOW(), NOW(), NOW()),
        (${studentUserId}, ${testInstId}, ${studentActor.email}, ${studentActor.name}, 'student', NULL, NOW(), NOW(), NOW())
    `;
    });

    afterAll(async () => {
      await sql`DELETE FROM public.activity_logs WHERE institution_id = ${testInstId}`.catch(
        () => {},
      );
      await sql`DELETE FROM public.institutions WHERE id = ${testInstId}`.catch(() => {});
    });

    it("correctly calculates total marks via Postgres generated total and rejects out-of-range marks [0, 20]", async () => {
      const section = await db.createSection(
        {
          sectionName: "CS-301: Algorithms",
          courseName: "B.S. Computer Science",
          academicYear: "2026-2027",
        },
        teacherActor,
      );

      const student = await db.addStudent(
        {
          name: "Test Student",
          email: `test.student.${section.id}@example.com`,
          rollNumber: "CS-001",
          sectionId: section.id,
        },
        teacherActor,
      );

      const updated = await db.updateStudentMarks(
        student.id,
        {
          internalMarks: 20,
          labRecordMarks: 18,
          practicalMarks: 19,
          projectMarks: 17,
        },
        teacherActor,
      );

      expect(updated.total).toBe(74);

      await expect(
        db.updateStudentMarks(student.id, { internalMarks: 25 }, teacherActor),
      ).rejects.toThrow(/cannot exceed 20/i);

      await expect(
        db.updateStudentMarks(student.id, { internalMarks: -5 }, teacherActor),
      ).rejects.toThrow(/cannot be negative/i);
    });

    it("computes academic letter grades accurately", () => {
      expect(computeGrade(76, 80)).toBe("O (Outstanding)");
      expect(computeGrade(68, 80)).toBe("A+ (Excellent)");
      expect(computeGrade(58, 80)).toBe("A (Very Good)");
      expect(computeGrade(50, 80)).toBe("B+ (Good)");
      expect(computeGrade(42, 80)).toBe("B (Above Average)");
      expect(computeGrade(34, 80)).toBe("C (Pass)");
      expect(computeGrade(25, 80)).toBe("F (Fail)");
    });

    it("manages sections with independent student records", async () => {
      const newSection = await db.createSection(
        {
          sectionName: "CS-405: Distributed Databases",
          courseName: "B.S. Computer Science",
          academicYear: "2026-2027",
        },
        teacherActor,
      );

      const fetched = await db.getSectionById(newSection.id, teacherActor);
      expect(fetched?.id).toBe(newSection.id);

      const newStudent = await db.addStudent(
        {
          name: "Hannah Lee",
          email: `h.lee.${newSection.id}@example.com`,
          rollNumber: "2024-CS-050",
          sectionId: newSection.id,
        },
        teacherActor,
      );

      const secStudents = await db.getStudents(newSection.id, teacherActor);
      expect(secStudents.some((s) => s.id === newStudent.id)).toBe(true);

      const anotherSection = await db.createSection(
        {
          sectionName: "IT-201: Web Systems",
          courseName: "Information Technology",
          academicYear: "2026-2027",
        },
        teacherActor,
      );

      const itStudents = await db.getStudents(anotherSection.id, teacherActor);
      expect(itStudents.some((s) => s.id === newStudent.id)).toBe(false);
    });

    it("supports group projects: student proposals and teacher approval workflow", async () => {
      const section = await db.createSection(
        {
          sectionName: "CS-302: Software Engineering",
          courseName: "Computer Science",
          academicYear: "2026-2027",
        },
        teacherActor,
      );

      const enrolled = await db.addStudent(
        {
          name: studentActor.name,
          email: studentActor.email,
          rollNumber: "2024-CS-010",
          sectionId: section.id,
        },
        teacherActor,
      );

      // Link student enrollment cleanly for verified dashboard lookup
      await sql`UPDATE public.students SET user_id = ${studentActor.id} WHERE id = ${enrolled.id}`;

      const request = await db.submitGroupRequest(
        {
          proposedGroupName: "Team Quantum",
          proposedProjectTitle: "Quantum Cryptography Protocol Simulator",
        },
        studentActor,
      );

      expect(request.status).toBe("Pending");
      const sectionReqs = await db.getGroupRequests(teacherActor, section.id);
      expect(sectionReqs.some((r) => r.id === request.id)).toBe(true);

      const reviewed = await db.reviewGroupRequest(
        request.id,
        "Approved",
        "Looks good",
        teacherActor,
      );
      expect(reviewed.status).toBe("Approved");

      const groups = await db.getProjectGroups(teacherActor, section.id);
      const createdGroup = groups.find((g) => g.groupName === "Team Quantum");
      expect(createdGroup).toBeDefined();
      expect(createdGroup?.projectTitle).toBe("Quantum Cryptography Protocol Simulator");
      expect(createdGroup?.members.length).toBe(1);

      const studentData = await getStudentDashboardData(studentActor);
      expect(studentData?.approvedGroup?.groupName).toBe("Team Quantum");
    }, 15000);

    it("parses and imports students from CSV text accurately", async () => {
      const section = await db.createSection(
        {
          sectionName: "CS-101: Intro to Programming",
          courseName: "Computer Science",
          academicYear: "2026-2027",
        },
        teacherActor,
      );

      const csvContent = `Roll No,Student Name,Email
2024-CS-020,Lucas Miller,l.miller@student.example.com
2024-CS-021,Emma Davis,e.davis@student.example.com`;

      const result = await parseAndImportCSV(csvContent, section.id, teacherActor);
      expect(result.addedCount).toBe(2);
      expect(result.errors.length).toBe(0);

      const imported = (await db.getStudents(section.id, teacherActor)).find(
        (s) => s.rollNumber === "2024-CS-020",
      );
      expect(imported).toBeDefined();
      expect(imported?.name).toBe("Lucas Miller");
    });

    it("provides student dashboard data with strictly persisted marks, assignments, and announcements", async () => {
      const dashStudentUserId = `usr-test-cs-s2-${crypto.randomUUID().slice(0, 8)}`;
      const dashStudentActor: User = {
        id: dashStudentUserId,
        name: "Dashboard Student",
        email: `dash.${testInstId}@example.com`,
        role: "student",
        institutionId: testInstId,
        createdAt: new Date().toISOString(),
      };

      await sql`
      INSERT INTO public.users (id, institution_id, email, name, role, email_verified_at, created_at, updated_at)
      VALUES (${dashStudentActor.id}, ${testInstId}, ${dashStudentActor.email}, ${dashStudentActor.name}, 'student', NOW(), NOW(), NOW())
    `;

      const section = await db.createSection(
        {
          sectionName: "CS-201: Data Structures",
          courseName: "Computer Science",
          academicYear: "2026-2027",
        },
        teacherActor,
      );

      const student = await db.addStudent(
        {
          name: dashStudentActor.name,
          email: dashStudentActor.email,
          rollNumber: "2024-CS-015",
          sectionId: section.id,
        },
        teacherActor,
      );

      await sql`UPDATE public.students SET user_id = ${dashStudentActor.id} WHERE id = ${student.id}`;

      await db.updateStudentMarks(
        student.id,
        {
          internalMarks: 18,
          labRecordMarks: 19,
          practicalMarks: 17,
          projectMarks: 18,
        },
        teacherActor,
      );

      await db.createAssignment(
        {
          title: "Binary Trees Lab",
          subject: "Data Structures",
          description: "Implement AVL and Red-Black trees",
          sectionId: section.id,
          deadline: "2026-12-10",
        },
        teacherActor,
      );

      await db.createAnnouncement(
        {
          title: "Midterm Exam Notice",
          message: "Midterm exam will be held next Tuesday.",
          sectionId: section.id,
          priority: "important",
        },
        teacherActor,
      );

      const dashData = await getStudentDashboardData(dashStudentActor);
      expect(dashData?.student.name).toBe("Dashboard Student");
      expect(dashData?.marks?.total).toBe(72);
      expect(dashData?.assignments.length).toBe(1);
      expect(dashData?.announcements.length).toBe(1);
    });
  },
);

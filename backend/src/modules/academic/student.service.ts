import { db } from "./db";
import type {
  Announcement,
  Assignment,
  GroupRequest,
  ProjectGroup,
  Section,
  Student,
  StudentMarks,
  User,
} from "@handover/shared";
import { computeGrade } from "./teacher.service";

export interface StudentDashboardData {
  student: Student;
  section: Section | null;
  marks: StudentMarks | null;
  grade: string;
  percentage: number;
  approvedGroup: ProjectGroup | null;
  pendingRequest: GroupRequest | null;
  assignments: Assignment[];
  announcements: Announcement[];
}

export async function getStudentDashboardData(actor: User): Promise<StudentDashboardData | null> {
  const student = await db.getActiveStudentForUser(actor);
  if (!student) return null;

  const [section, marks, groups, requests, assignments, announcements] = await Promise.all([
    db.getSectionById(student.sectionId, actor),
    db.getStudentMarks(student.id, actor),
    db.getProjectGroups(actor, student.sectionId),
    db.getGroupRequests(actor, student.sectionId),
    db.getAssignments(actor, student.sectionId),
    db.getAnnouncements(actor, student.sectionId),
  ]);

  const total = marks?.total ?? 0;
  const maxTotal = marks?.maxTotal ?? 80;
  const percentage = Math.round((total / maxTotal) * 100);
  const grade = computeGrade(total, maxTotal);

  const approvedGroup =
    groups.find(
      (g) => g.id === student.projectGroupId || g.members.some((m) => m.studentId === student.id),
    ) || null;

  const pendingRequest =
    requests.find((r) => r.studentId === student.id && r.status === "Pending") || null;

  return {
    student,
    section,
    marks,
    grade,
    percentage,
    approvedGroup,
    pendingRequest,
    assignments,
    announcements,
  };
}

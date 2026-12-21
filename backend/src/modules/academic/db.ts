import crypto from "node:crypto";
import { sql } from "../../config/database";
import {
  AuthorizationError,
  UpdateStudentMarksSchema,
  type ActivityLog,
  type Announcement,
  type Assignment,
  type GroupRequest,
  type ProjectGroup,
  type ProjectGroupMember,
  type Section,
  type Student,
  type StudentMarks,
  type User,
} from "@handover/shared";

type QueryClient = typeof sql;

export class DomainError extends Error {
  public status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "DomainError";
    this.status = status;
  }
}

interface SectionRow {
  id: string;
  institution_id: string;
  section_name: string;
  course_name: string;
  academic_year: string;
  teacher_id: string;
  created_at: string | Date;
  updated_at: string | Date | null;
  deleted_at: string | Date | null;
}

interface StudentRow {
  id: string;
  user_id: string | null;
  institution_id: string;
  section_id: string;
  name: string;
  roll_number: string;
  email: string;
  project_group_id: string | null;
  created_at: string | Date;
  updated_at: string | Date | null;
  deleted_at: string | Date | null;
}

interface MarksRow {
  id: string;
  institution_id: string;
  section_id: string;
  student_id: string;
  internal_marks: string | number;
  lab_record_marks: string | number;
  practical_marks: string | number;
  project_marks: string | number;
  assignment_marks: string | number;
  total: string | number;
  max_total: string | number;
  updated_by: string;
  updated_at: string | Date;
  deleted_at: string | Date | null;
}

interface AssignmentRow {
  id: string;
  institution_id: string;
  section_id: string;
  title: string;
  subject: string;
  description: string | null;
  deadline: string;
  status: "Active" | "Closed";
  created_by: string;
  created_at: string | Date;
  updated_at: string | Date | null;
  deleted_at: string | Date | null;
}

interface ProjectGroupRow {
  id: string;
  institution_id: string;
  section_id: string;
  group_name: string;
  project_title: string;
  project_description: string | null;
  guide: string;
  status: "In Progress" | "Pending Review" | "Completed" | "Approved";
  project_marks: string | number;
  max_project_marks: string | number;
  approved_by: string;
  members: ProjectGroupMember[] | string | null;
  created_at: string | Date;
  updated_at: string | Date;
  deleted_at: string | Date | null;
}

interface GroupRequestRow {
  id: string;
  institution_id: string;
  student_id: string;
  student_name: string;
  section_id: string;
  proposed_group_name: string;
  proposed_project_title: string;
  proposed_members: string[] | string | null;
  status: "Pending" | "Approved" | "Rejected";
  reviewed_by: string | null;
  feedback: string | null;
  created_at: string | Date;
  updated_at: string | Date | null;
  deleted_at: string | Date | null;
}

interface AnnouncementRow {
  id: string;
  institution_id: string;
  section_id: string;
  title: string;
  message: string;
  teacher_name: string;
  priority: "normal" | "important";
  created_at: string | Date;
  updated_at: string | Date | null;
  deleted_at: string | Date | null;
}

function toIso(val: string | Date | null | undefined): string {
  if (!val) return new Date().toISOString();
  return val instanceof Date ? val.toISOString() : String(val);
}

function toOptIso(val: string | Date | null | undefined): string | null {
  if (!val) return null;
  return val instanceof Date ? val.toISOString() : String(val);
}

function mapSection(row: SectionRow): Section {
  return {
    id: row.id,
    institutionId: row.institution_id,
    sectionName: row.section_name,
    courseName: row.course_name,
    academicYear: row.academic_year,
    teacherId: row.teacher_id,
    createdAt: toIso(row.created_at),
    updatedAt: row.updated_at ? toIso(row.updated_at) : undefined,
    deletedAt: toOptIso(row.deleted_at),
  };
}

function mapStudent(row: StudentRow): Student {
  return {
    id: row.id,
    userId: row.user_id ?? "",
    institutionId: row.institution_id,
    sectionId: row.section_id,
    name: row.name,
    rollNumber: row.roll_number,
    email: row.email,
    projectGroupId: row.project_group_id ?? undefined,
    createdAt: toIso(row.created_at),
    updatedAt: row.updated_at ? toIso(row.updated_at) : undefined,
    deletedAt: toOptIso(row.deleted_at),
  };
}

function mapMarks(row: MarksRow): StudentMarks {
  return {
    id: row.id,
    institutionId: row.institution_id,
    sectionId: row.section_id,
    studentId: row.student_id,
    internalMarks: Number(row.internal_marks ?? 0),
    labRecordMarks: Number(row.lab_record_marks ?? 0),
    practicalMarks: Number(row.practical_marks ?? 0),
    projectMarks: Number(row.project_marks ?? 0),
    assignmentMarks: Number(row.assignment_marks ?? 0),
    total: Number(row.total ?? 0),
    maxTotal: Number(row.max_total ?? 80),
    updatedBy: row.updated_by,
    updatedAt: toIso(row.updated_at),
    deletedAt: toOptIso(row.deleted_at),
  };
}

function mapAssignment(row: AssignmentRow): Assignment {
  return {
    id: row.id,
    institutionId: row.institution_id,
    sectionId: row.section_id,
    title: row.title,
    subject: row.subject,
    description: row.description ?? "",
    deadline: row.deadline,
    status: row.status,
    createdBy: row.created_by,
    createdAt: toIso(row.created_at),
    updatedAt: row.updated_at ? toIso(row.updated_at) : undefined,
    deletedAt: toOptIso(row.deleted_at),
  };
}

function parseJsonArray<T>(val: T[] | string | null): T[] {
  if (!val) return [];
  if (Array.isArray(val)) return val;
  try {
    const parsed = JSON.parse(val);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function mapProjectGroup(row: ProjectGroupRow): ProjectGroup {
  const statusVal = row.status === "Approved" ? "Completed" : row.status;
  return {
    id: row.id,
    institutionId: row.institution_id,
    sectionId: row.section_id,
    groupName: row.group_name,
    projectTitle: row.project_title,
    projectDescription: row.project_description ?? "",
    guide: row.guide,
    status: statusVal,
    projectMarks: Number(row.project_marks ?? 0),
    maxProjectMarks: Number(row.max_project_marks ?? 20),
    approvedBy: row.approved_by,
    members: parseJsonArray<ProjectGroupMember>(row.members),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    deletedAt: toOptIso(row.deleted_at),
  };
}

function mapGroupRequest(row: GroupRequestRow): GroupRequest {
  return {
    id: row.id,
    institutionId: row.institution_id,
    studentId: row.student_id,
    studentName: row.student_name,
    sectionId: row.section_id,
    proposedGroupName: row.proposed_group_name,
    proposedProjectTitle: row.proposed_project_title,
    proposedMembers: parseJsonArray<string>(row.proposed_members),
    status: row.status,
    reviewedBy: row.reviewed_by ?? undefined,
    feedback: row.feedback ?? undefined,
    createdAt: toIso(row.created_at),
    updatedAt: row.updated_at ? toIso(row.updated_at) : undefined,
    deletedAt: toOptIso(row.deleted_at),
  };
}

function mapAnnouncement(row: AnnouncementRow): Announcement {
  return {
    id: row.id,
    institutionId: row.institution_id,
    sectionId: row.section_id,
    title: row.title,
    message: row.message,
    teacherName: row.teacher_name,
    priority: row.priority,
    createdAt: toIso(row.created_at),
    updatedAt: row.updated_at ? toIso(row.updated_at) : undefined,
    deletedAt: toOptIso(row.deleted_at),
  };
}

function requireInstitutionId(user: User): string {
  if (!user.institutionId) {
    throw new AuthorizationError("User is not scoped to an institution", "FORBIDDEN");
  }
  return user.institutionId;
}

class PostgresAcademicStore {
  private async logActivity(
    q: QueryClient,
    institutionId: string,
    actorUserId: string,
    action: string,
    description: string,
    type: ActivityLog["type"],
  ): Promise<void> {
    const id = `act_${crypto.randomUUID()}`;
    await q`
      INSERT INTO public.activity_logs (
        id, institution_id, actor_user_id, action, description, type, timestamp
      )
      VALUES (
        ${id}, ${institutionId}, ${actorUserId}, ${action}, ${description}, ${type}, NOW()
      )
    `;
  }

  public async getRecentActivityLogs(actor: User, limit = 30): Promise<ActivityLog[]> {
    if (actor.role !== "teacher" && actor.role !== "admin") {
      throw new AuthorizationError(
        "Only faculty and administrators can view activity logs.",
        "FORBIDDEN",
      );
    }
    const institutionId = requireInstitutionId(actor);
    const safeLimit = Math.min(Math.max(1, Math.trunc(limit)), 100);

    interface ActivityLogRow {
      id: string;
      institution_id: string;
      action: string;
      description: string;
      type: ActivityLog["type"];
      timestamp: string | Date;
    }

    const rows =
      actor.role === "admin"
        ? await sql<ActivityLogRow[]>`
            SELECT id, institution_id, action, description, type, timestamp
            FROM public.activity_logs
            WHERE institution_id = ${institutionId}
            ORDER BY timestamp DESC
            LIMIT ${safeLimit}
          `
        : await sql<ActivityLogRow[]>`
            SELECT id, institution_id, action, description, type, timestamp
            FROM public.activity_logs
            WHERE institution_id = ${institutionId}
              AND actor_user_id = ${actor.id}
            ORDER BY timestamp DESC
            LIMIT ${safeLimit}
          `;

    return rows.map((row) => ({
      id: row.id,
      institutionId: row.institution_id,
      action: row.action,
      description: row.description,
      type: row.type,
      timestamp:
        row.timestamp instanceof Date ? row.timestamp.toISOString() : String(row.timestamp),
    }));
  }

  /**
   * Verifies that an active section exists inside the actor's institution, and if actor is a
   * teacher, that actor owns the section (teacher_id = actor.id). Admins are strictly scoped
   * to their own institution.
   */
  public async assertSectionAccess(
    sectionId: string,
    actor: User,
    client: QueryClient = sql,
  ): Promise<Section> {
    const institutionId = requireInstitutionId(actor);
    const rows = (await client<SectionRow[]>`
      SELECT
        id, institution_id, section_name, course_name, academic_year,
        teacher_id, created_at, updated_at, deleted_at
      FROM public.sections
      WHERE id = ${sectionId}
        AND deleted_at IS NULL
      LIMIT 1
    `) as SectionRow[];

    const row = rows[0];
    if (!row) {
      throw new AuthorizationError("Section not found", "NOT_FOUND");
    }

    if (row.institution_id !== institutionId) {
      throw new AuthorizationError("Access denied across institutions", "FORBIDDEN");
    }

    if (actor.role === "teacher" && row.teacher_id !== actor.id) {
      throw new AuthorizationError("Access denied: you do not own this section", "FORBIDDEN");
    }

    if (actor.role !== "teacher" && actor.role !== "admin") {
      throw new AuthorizationError("Forbidden", "FORBIDDEN");
    }

    return mapSection(row);
  }

  // --- Sections ---
  public async getSections(actor: User): Promise<Section[]> {
    const institutionId = requireInstitutionId(actor);

    if (actor.role === "teacher") {
      const rows = (await sql<SectionRow[]>`
        SELECT
          id, institution_id, section_name, course_name, academic_year,
          teacher_id, created_at, updated_at, deleted_at
        FROM public.sections
        WHERE institution_id = ${institutionId}
          AND teacher_id = ${actor.id}
          AND deleted_at IS NULL
        ORDER BY created_at DESC
      `) as SectionRow[];
      return rows.map(mapSection);
    }

    if (actor.role === "admin") {
      const rows = (await sql<SectionRow[]>`
        SELECT
          id, institution_id, section_name, course_name, academic_year,
          teacher_id, created_at, updated_at, deleted_at
        FROM public.sections
        WHERE institution_id = ${institutionId}
          AND deleted_at IS NULL
        ORDER BY created_at DESC
      `) as SectionRow[];
      return rows.map(mapSection);
    }

    throw new AuthorizationError("Forbidden", "FORBIDDEN");
  }

  public async getSectionById(sectionId: string, actor: User): Promise<Section | null> {
    const institutionId = requireInstitutionId(actor);
    if (actor.role === "student") {
      const student = await this.getActiveStudentForUser(actor);
      if (!student || student.sectionId !== sectionId) {
        return null;
      }
      const rows = (await sql<SectionRow[]>`
        SELECT
          id, institution_id, section_name, course_name, academic_year,
          teacher_id, created_at, updated_at, deleted_at
        FROM public.sections
        WHERE id = ${sectionId}
          AND institution_id = ${institutionId}
          AND deleted_at IS NULL
        LIMIT 1
      `) as SectionRow[];
      return rows[0] ? mapSection(rows[0]) : null;
    }

    return this.assertSectionAccess(sectionId, actor);
  }

  public async createSection(
    data: { sectionName: string; courseName: string; academicYear: string },
    actor: User,
  ): Promise<Section> {
    const institutionId = requireInstitutionId(actor);
    if (actor.role !== "teacher" && actor.role !== "admin") {
      throw new AuthorizationError("Forbidden", "FORBIDDEN");
    }

    return sql.begin(async (tx) => {
      const q = tx as unknown as QueryClient;
      const sectionId = `sec_${crypto.randomUUID()}`;
      const rows = (await q<SectionRow[]>`
        INSERT INTO public.sections (
          id, institution_id, section_name, course_name, academic_year, teacher_id, created_at, updated_at
        )
        VALUES (
          ${sectionId},
          ${institutionId},
          ${data.sectionName.trim()},
          ${data.courseName.trim()},
          ${data.academicYear.trim()},
          ${actor.id},
          NOW(),
          NOW()
        )
        RETURNING
          id, institution_id, section_name, course_name, academic_year,
          teacher_id, created_at, updated_at, deleted_at
      `) as SectionRow[];

      const created = rows[0];
      if (!created) throw new Error("Failed to create section");

      await this.logActivity(
        q,
        institutionId,
        actor.id,
        "Section Created",
        `Created section "${created.section_name}".`,
        "section",
      );

      return mapSection(created);
    });
  }

  public async updateSection(
    sectionId: string,
    data: {
      sectionName?: string | undefined;
      courseName?: string | undefined;
      academicYear?: string | undefined;
    },
    actor: User,
  ): Promise<Section> {
    const institutionId = requireInstitutionId(actor);

    return sql.begin(async (tx) => {
      const q = tx as unknown as QueryClient;
      const existing = await this.assertSectionAccess(sectionId, actor, q);

      const nextSectionName =
        data.sectionName !== undefined ? data.sectionName.trim() : existing.sectionName;
      const nextCourseName =
        data.courseName !== undefined ? data.courseName.trim() : existing.courseName;
      const nextAcademicYear =
        data.academicYear !== undefined ? data.academicYear.trim() : existing.academicYear;

      const updatedRows = (await q<SectionRow[]>`
        UPDATE public.sections
        SET
          section_name = ${nextSectionName},
          course_name = ${nextCourseName},
          academic_year = ${nextAcademicYear},
          updated_at = NOW()
        WHERE id = ${existing.id}
          AND institution_id = ${institutionId}
          AND deleted_at IS NULL
        RETURNING
          id, institution_id, section_name, course_name, academic_year,
          teacher_id, created_at, updated_at, deleted_at
      `) as SectionRow[];

      const updated = updatedRows[0];
      if (!updated) throw new Error("Failed to update section");

      await this.logActivity(
        q,
        institutionId,
        actor.id,
        "Section Updated",
        `Updated section "${updated.section_name}".`,
        "section",
      );

      return mapSection(updated);
    });
  }

  public async deleteSection(sectionId: string, actor: User): Promise<boolean> {
    const institutionId = requireInstitutionId(actor);
    return sql.begin(async (tx) => {
      const q = tx as unknown as QueryClient;
      const section = await this.assertSectionAccess(sectionId, actor, q);

      await q`
        UPDATE public.sections
        SET deleted_at = NOW(), updated_at = NOW()
        WHERE id = ${section.id} AND institution_id = ${institutionId} AND deleted_at IS NULL
      `;

      await q`
        UPDATE public.students
        SET deleted_at = NOW(), updated_at = NOW()
        WHERE section_id = ${section.id} AND institution_id = ${institutionId} AND deleted_at IS NULL
      `;

      await q`
        UPDATE public.marks
        SET deleted_at = NOW(), updated_at = NOW()
        WHERE section_id = ${section.id} AND institution_id = ${institutionId} AND deleted_at IS NULL
      `;

      await q`
        UPDATE public.assignments
        SET deleted_at = NOW(), updated_at = NOW()
        WHERE section_id = ${section.id} AND institution_id = ${institutionId} AND deleted_at IS NULL
      `;

      await q`
        UPDATE public.project_groups
        SET deleted_at = NOW(), updated_at = NOW()
        WHERE section_id = ${section.id} AND institution_id = ${institutionId} AND deleted_at IS NULL
      `;

      await q`
        UPDATE public.group_requests
        SET deleted_at = NOW(), updated_at = NOW()
        WHERE section_id = ${section.id} AND institution_id = ${institutionId} AND deleted_at IS NULL
      `;

      await q`
        UPDATE public.announcements
        SET deleted_at = NOW(), updated_at = NOW()
        WHERE section_id = ${section.id} AND institution_id = ${institutionId} AND deleted_at IS NULL
      `;

      await q`
        UPDATE public.assignment_submissions
        SET deleted_at = NOW(), updated_at = NOW()
        WHERE section_id = ${section.id} AND institution_id = ${institutionId} AND deleted_at IS NULL
      `;

      await q`
        UPDATE public.marks_reconciliation_alerts
        SET status = 'DISMISSED', resolved_at = NOW(), resolved_by = ${actor.id}, updated_at = NOW()
        WHERE section_id = ${section.id} AND institution_id = ${institutionId} AND status = 'ACTIVE'
      `;

      await this.logActivity(
        q,
        institutionId,
        actor.id,
        "Section Deleted",
        `Deleted section "${section.sectionName}".`,
        "section",
      );

      return true;
    });
  }

  // --- Students ---
  public async getActiveStudentForUser(user: User): Promise<Student | null> {
    const institutionId = requireInstitutionId(user);
    const rows = (await sql<StudentRow[]>`
      SELECT
        st.id,
        st.user_id,
        st.institution_id,
        st.section_id,
        st.name,
        st.roll_number,
        st.email,
        st.project_group_id,
        st.created_at,
        st.updated_at,
        st.deleted_at
      FROM public.students st
      JOIN public.sections sec ON sec.id = st.section_id
      WHERE st.user_id = ${user.id}
        AND st.institution_id = ${institutionId}
        AND st.deleted_at IS NULL
        AND sec.deleted_at IS NULL
      ORDER BY st.created_at ASC
      LIMIT 1
    `) as StudentRow[];

    return rows[0] ? mapStudent(rows[0]) : null;
  }

  public async getStudents(sectionId: string, actor: User): Promise<Student[]> {
    const institutionId = requireInstitutionId(actor);
    await this.assertSectionAccess(sectionId, actor);

    const rows = (await sql<StudentRow[]>`
      SELECT
        id, user_id, institution_id, section_id, name, roll_number, email,
        project_group_id, created_at, updated_at, deleted_at
      FROM public.students
      WHERE section_id = ${sectionId}
        AND institution_id = ${institutionId}
        AND deleted_at IS NULL
      ORDER BY roll_number ASC, created_at ASC
    `) as StudentRow[];

    return rows.map(mapStudent);
  }

  private async resolveActiveStudent(
    actor: User,
    preloadedStudent?: Student | null,
  ): Promise<Student | null> {
    const institutionId = requireInstitutionId(actor);
    if (
      preloadedStudent &&
      preloadedStudent.userId === actor.id &&
      preloadedStudent.institutionId === institutionId &&
      !preloadedStudent.deletedAt
    ) {
      return preloadedStudent;
    }
    return this.getActiveStudentForUser(actor);
  }

  /**
   * Loads section, marks, project groups, group requests, assignments, and announcements
   * for a student in a single Postgres round-trip instead of 16 sequential/duplicate queries.
   */
  public async getStudentDashboardBundle(
    actor: User,
    preloadedStudent?: Student | null,
  ): Promise<{
    student: Student;
    section: Section | null;
    marks: StudentMarks | null;
    groups: ProjectGroup[];
    requests: GroupRequest[];
    assignments: Assignment[];
    announcements: Announcement[];
  } | null> {
    const institutionId = requireInstitutionId(actor);
    const student = await this.resolveActiveStudent(actor, preloadedStudent);
    if (!student) return null;

    const rows = (await sql<
      Array<{
        section_row: SectionRow | string | null;
        marks_row: MarksRow | string | null;
        groups_json: ProjectGroupRow[] | string;
        requests_json: GroupRequestRow[] | string;
        assignments_json: AssignmentRow[] | string;
        announcements_json: AnnouncementRow[] | string;
      }>
    >`
      SELECT
        (
          SELECT jsonb_build_object(
            'id', s.id,
            'institution_id', s.institution_id,
            'section_name', s.section_name,
            'course_name', s.course_name,
            'academic_year', s.academic_year,
            'teacher_id', s.teacher_id,
            'created_at', s.created_at,
            'updated_at', s.updated_at,
            'deleted_at', s.deleted_at
          )
          FROM public.sections s
          WHERE s.id = ${student.sectionId}
            AND s.institution_id = ${institutionId}
            AND s.deleted_at IS NULL
          LIMIT 1
        ) AS section_row,
        (
          SELECT jsonb_build_object(
            'id', m.id,
            'institution_id', m.institution_id,
            'section_id', m.section_id,
            'student_id', m.student_id,
            'internal_marks', m.internal_marks,
            'lab_record_marks', m.lab_record_marks,
            'practical_marks', m.practical_marks,
            'project_marks', m.project_marks,
            'assignment_marks', m.assignment_marks,
            'total', m.total,
            'max_total', m.max_total,
            'updated_by', m.updated_by,
            'updated_at', m.updated_at,
            'deleted_at', m.deleted_at
          )
          FROM public.marks m
          WHERE m.student_id = ${student.id}
            AND m.institution_id = ${institutionId}
            AND m.deleted_at IS NULL
          LIMIT 1
        ) AS marks_row,
        COALESCE(
          (
            SELECT jsonb_agg(sub.row_data ORDER BY sub.created_at DESC)
            FROM (
              SELECT
                g.created_at,
                jsonb_build_object(
                  'id', g.id,
                  'institution_id', g.institution_id,
                  'section_id', g.section_id,
                  'group_name', g.group_name,
                  'project_title', g.project_title,
                  'project_description', g.project_description,
                  'guide', g.guide,
                  'project_marks', g.project_marks,
                  'max_project_marks', g.max_project_marks,
                  'status', g.status,
                  'approved_by', g.approved_by,
                  'members', g.members,
                  'created_at', g.created_at,
                  'updated_at', g.updated_at,
                  'deleted_at', g.deleted_at
                ) AS row_data
              FROM public.project_groups g
              WHERE g.institution_id = ${institutionId}
                AND g.section_id = ${student.sectionId}
                AND g.deleted_at IS NULL
            ) sub
          ),
          '[]'::jsonb
        ) AS groups_json,
        COALESCE(
          (
            SELECT jsonb_agg(sub.row_data ORDER BY sub.created_at DESC)
            FROM (
              SELECT
                gr.created_at,
                jsonb_build_object(
                  'id', gr.id,
                  'institution_id', gr.institution_id,
                  'student_id', gr.student_id,
                  'student_name', gr.student_name,
                  'section_id', gr.section_id,
                  'proposed_group_name', gr.proposed_group_name,
                  'proposed_project_title', gr.proposed_project_title,
                  'proposed_members', gr.proposed_members,
                  'status', gr.status,
                  'reviewed_by', gr.reviewed_by,
                  'feedback', gr.feedback,
                  'created_at', gr.created_at,
                  'updated_at', gr.updated_at,
                  'deleted_at', gr.deleted_at
                ) AS row_data
              FROM public.group_requests gr
              WHERE gr.institution_id = ${institutionId}
                AND gr.student_id = ${student.id}
                AND gr.deleted_at IS NULL
            ) sub
          ),
          '[]'::jsonb
        ) AS requests_json,
        COALESCE(
          (
            SELECT jsonb_agg(sub.row_data ORDER BY sub.deadline ASC)
            FROM (
              SELECT
                a.deadline,
                jsonb_build_object(
                  'id', a.id,
                  'institution_id', a.institution_id,
                  'section_id', a.section_id,
                  'title', a.title,
                  'subject', a.subject,
                  'description', a.description,
                  'deadline', a.deadline,
                  'status', a.status,
                  'created_by', a.created_by,
                  'created_at', a.created_at,
                  'updated_at', a.updated_at,
                  'deleted_at', a.deleted_at
                ) AS row_data
              FROM public.assignments a
              WHERE a.institution_id = ${institutionId}
                AND a.section_id = ${student.sectionId}
                AND a.deleted_at IS NULL
            ) sub
          ),
          '[]'::jsonb
        ) AS assignments_json,
        COALESCE(
          (
            SELECT jsonb_agg(sub.row_data ORDER BY sub.created_at DESC)
            FROM (
              SELECT
                an.created_at,
                jsonb_build_object(
                  'id', an.id,
                  'institution_id', an.institution_id,
                  'section_id', an.section_id,
                  'title', an.title,
                  'message', an.message,
                  'teacher_name', an.teacher_name,
                  'priority', an.priority,
                  'created_at', an.created_at,
                  'updated_at', an.updated_at,
                  'deleted_at', an.deleted_at
                ) AS row_data
              FROM public.announcements an
              WHERE an.institution_id = ${institutionId}
                AND an.section_id = ${student.sectionId}
                AND an.deleted_at IS NULL
            ) sub
          ),
          '[]'::jsonb
        ) AS announcements_json
    `) as Array<{
      section_row: SectionRow | string | null;
      marks_row: MarksRow | string | null;
      groups_json: ProjectGroupRow[] | string;
      requests_json: GroupRequestRow[] | string;
      assignments_json: AssignmentRow[] | string;
      announcements_json: AnnouncementRow[] | string;
    }>;

    const result = rows[0];
    const rawSection =
      typeof result?.section_row === "string"
        ? (JSON.parse(result.section_row) as SectionRow)
        : (result?.section_row ?? null);
    const rawMarks =
      typeof result?.marks_row === "string"
        ? (JSON.parse(result.marks_row) as MarksRow)
        : (result?.marks_row ?? null);

    return {
      student,
      section: rawSection ? mapSection(rawSection) : null,
      marks: rawMarks ? mapMarks(rawMarks) : null,
      groups: parseJsonArray<ProjectGroupRow>(result?.groups_json ?? null).map(mapProjectGroup),
      requests: parseJsonArray<GroupRequestRow>(result?.requests_json ?? null).map(mapGroupRequest),
      assignments: parseJsonArray<AssignmentRow>(result?.assignments_json ?? null).map(
        mapAssignment,
      ),
      announcements: parseJsonArray<AnnouncementRow>(result?.announcements_json ?? null).map(
        mapAnnouncement,
      ),
    };
  }

  public async getUnassignedSectionClassmates(
    actor: User,
    preloadedStudent?: Student | null,
  ): Promise<
    Array<{
      id: string;
      name: string;
      rollNumber: string;
      sectionId: string;
    }>
  > {
    const institutionId = requireInstitutionId(actor);
    const student = await this.resolveActiveStudent(actor, preloadedStudent);
    if (!student) {
      throw new AuthorizationError("Active student enrollment not found", "FORBIDDEN");
    }

    const rows = (await sql<
      Array<{ id: string; name: string; roll_number: string; section_id: string }>
    >`
      SELECT id, name, roll_number, section_id
      FROM public.students
      WHERE institution_id = ${institutionId}
        AND section_id = ${student.sectionId}
        AND deleted_at IS NULL
        AND project_group_id IS NULL
        AND id <> ${student.id}
      ORDER BY roll_number ASC, name ASC
    `) as Array<{ id: string; name: string; roll_number: string; section_id: string }>;

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      rollNumber: row.roll_number,
      sectionId: row.section_id,
    }));
  }

  public async getStudentByIdForActor(studentId: string, actor: User): Promise<Student> {
    const institutionId = requireInstitutionId(actor);
    const rows = (await sql<StudentRow[]>`
      SELECT
        st.id, st.user_id, st.institution_id, st.section_id, st.name, st.roll_number, st.email,
        st.project_group_id, st.created_at, st.updated_at, st.deleted_at
      FROM public.students st
      JOIN public.sections sec ON sec.id = st.section_id
      WHERE st.id = ${studentId}
        AND st.deleted_at IS NULL
        AND sec.deleted_at IS NULL
      LIMIT 1
    `) as StudentRow[];

    const row = rows[0];
    if (!row) {
      throw new AuthorizationError("Student not found", "NOT_FOUND");
    }

    if (row.institution_id !== institutionId) {
      throw new AuthorizationError("Access denied across institutions", "FORBIDDEN");
    }

    if (actor.role === "student") {
      if (row.user_id !== actor.id) {
        throw new AuthorizationError("Access denied", "FORBIDDEN");
      }
      return mapStudent(row);
    }

    await this.assertSectionAccess(row.section_id, actor);
    return mapStudent(row);
  }

  public async addStudent(
    data: {
      name: string;
      email: string;
      rollNumber: string;
      sectionId: string;
      projectGroupId?: string | undefined;
    },
    actor: User,
  ): Promise<Student> {
    const institutionId = requireInstitutionId(actor);
    const normalizedEmail = data.email.trim().toLowerCase();
    const trimmedRoll = data.rollNumber.trim();
    const trimmedName = data.name.trim();

    return sql.begin(async (tx) => {
      const q = tx as unknown as QueryClient;
      await this.assertSectionAccess(data.sectionId, actor, q);

      const dupRoll = (await q<Array<{ id: string }>>`
        SELECT id FROM public.students
        WHERE section_id = ${data.sectionId}
          AND LOWER(roll_number) = LOWER(${trimmedRoll})
          AND deleted_at IS NULL
        LIMIT 1
      `) as Array<{ id: string }>;

      if (dupRoll.length > 0) {
        throw new DomainError(
          `Roll number "${trimmedRoll}" is already enrolled in this section`,
          409,
        );
      }

      if (data.projectGroupId) {
        const groupRows = (await q<Array<{ id: string }>>`
          SELECT id FROM public.project_groups
          WHERE id = ${data.projectGroupId}
            AND section_id = ${data.sectionId}
            AND institution_id = ${institutionId}
            AND deleted_at IS NULL
          LIMIT 1
        `) as Array<{ id: string }>;
        if (groupRows.length === 0) {
          throw new DomainError("Project group does not belong to this section", 400);
        }
      }

      const studentId = `stud_${crypto.randomUUID()}`;
      // user_id remains NULL until a verified account logs in (prevents unverified link hijacking)
      const insertedStudents = (await q<StudentRow[]>`
        INSERT INTO public.students (
          id, institution_id, section_id, name, roll_number, email,
          project_group_id, user_id, created_at, updated_at
        )
        VALUES (
          ${studentId},
          ${institutionId},
          ${data.sectionId},
          ${trimmedName},
          ${trimmedRoll},
          ${normalizedEmail},
          ${data.projectGroupId ?? null},
          NULL,
          NOW(),
          NOW()
        )
        RETURNING
          id, user_id, institution_id, section_id, name, roll_number, email,
          project_group_id, created_at, updated_at, deleted_at
      `) as StudentRow[];

      const created = insertedStudents[0];
      if (!created) throw new Error("Failed to add student");

      const markId = `mark_${crypto.randomUUID()}`;
      await q`
        INSERT INTO public.marks (
          id, institution_id, section_id, student_id,
          internal_marks, lab_record_marks, practical_marks, project_marks, assignment_marks,
          max_total, updated_by, created_at, updated_at
        )
        VALUES (
          ${markId},
          ${institutionId},
          ${data.sectionId},
          ${studentId},
          0, 0, 0, 0, 0,
          80,
          ${actor.id},
          NOW(),
          NOW()
        )
      `;

      await this.logActivity(
        q,
        institutionId,
        actor.id,
        "Student Added",
        `Added student ${created.name} (Roll ${created.roll_number}).`,
        "student",
      );

      return mapStudent(created);
    });
  }

  /**
   * Atomically imports a validated batch of students into a section inside a single
   * transaction using unnest() batch inserts (O(1) query count instead of O(N) transactions).
   */
  public async bulkAddStudents(
    sectionId: string,
    rows: Array<{ name: string; email: string; rollNumber: string }>,
    actor: User,
  ): Promise<{ addedCount: number; skippedDuplicates: number }> {
    if (rows.length === 0) {
      return { addedCount: 0, skippedDuplicates: 0 };
    }
    const institutionId = requireInstitutionId(actor);

    return sql.begin(async (tx) => {
      const q = tx as unknown as QueryClient;
      await this.assertSectionAccess(sectionId, actor, q);

      const existing = (await q<Array<{ roll_number: string; email: string }>>`
        SELECT roll_number, email
        FROM public.students
        WHERE section_id = ${sectionId}
          AND institution_id = ${institutionId}
          AND deleted_at IS NULL
      `) as Array<{ roll_number: string; email: string }>;

      const existingRolls = new Set(existing.map((r) => r.roll_number.toLowerCase()));
      const existingEmails = new Set(existing.map((r) => r.email.toLowerCase()));

      const toInsert: Array<{
        studentId: string;
        markId: string;
        name: string;
        rollNumber: string;
        email: string;
      }> = [];
      let skippedDuplicates = 0;

      for (const row of rows) {
        const trimmedRoll = row.rollNumber.trim();
        const trimmedName = row.name.trim();
        const normalizedEmail = row.email.trim().toLowerCase();
        if (existingRolls.has(trimmedRoll.toLowerCase()) || existingEmails.has(normalizedEmail)) {
          skippedDuplicates++;
          continue;
        }
        existingRolls.add(trimmedRoll.toLowerCase());
        existingEmails.add(normalizedEmail);
        toInsert.push({
          studentId: `stud_${crypto.randomUUID()}`,
          markId: `mark_${crypto.randomUUID()}`,
          name: trimmedName,
          rollNumber: trimmedRoll,
          email: normalizedEmail,
        });
      }

      if (toInsert.length === 0) {
        return { addedCount: 0, skippedDuplicates };
      }

      const studentIds = toInsert.map((r) => r.studentId);
      const markIds = toInsert.map((r) => r.markId);
      const names = toInsert.map((r) => r.name);
      const rolls = toInsert.map((r) => r.rollNumber);
      const emails = toInsert.map((r) => r.email);

      await q`
        INSERT INTO public.students (
          id, institution_id, section_id, name, roll_number, email,
          project_group_id, user_id, created_at, updated_at
        )
        SELECT
          u.id,
          ${institutionId},
          ${sectionId},
          u.name,
          u.roll_number,
          u.email,
          NULL,
          NULL,
          NOW(),
          NOW()
        FROM unnest(
          ${studentIds}::text[],
          ${names}::text[],
          ${rolls}::text[],
          ${emails}::text[]
        ) AS u(id, name, roll_number, email)
      `;

      await q`
        INSERT INTO public.marks (
          id, institution_id, section_id, student_id,
          internal_marks, lab_record_marks, practical_marks, project_marks, assignment_marks,
          max_total, updated_by, created_at, updated_at
        )
        SELECT
          u.mark_id,
          ${institutionId},
          ${sectionId},
          u.student_id,
          0, 0, 0, 0, 0,
          80,
          ${actor.id},
          NOW(),
          NOW()
        FROM unnest(
          ${markIds}::text[],
          ${studentIds}::text[]
        ) AS u(mark_id, student_id)
      `;

      await this.logActivity(
        q,
        institutionId,
        actor.id,
        "Students Imported",
        `Imported ${toInsert.length} student(s) via CSV.`,
        "student",
      );

      return { addedCount: toInsert.length, skippedDuplicates };
    });
  }

  public async updateStudent(
    studentId: string,
    updates: {
      name?: string | undefined;
      email?: string | undefined;
      rollNumber?: string | undefined;
    },
    actor: User,
  ): Promise<Student> {
    const institutionId = requireInstitutionId(actor);

    return sql.begin(async (tx) => {
      const q = tx as unknown as QueryClient;
      const rows = (await q<StudentRow[]>`
        SELECT
          st.id, st.user_id, st.institution_id, st.section_id, st.name, st.roll_number, st.email,
          st.project_group_id, st.created_at, st.updated_at, st.deleted_at
        FROM public.students st
        JOIN public.sections sec ON sec.id = st.section_id
        WHERE st.id = ${studentId}
          AND st.institution_id = ${institutionId}
          AND st.deleted_at IS NULL
          AND sec.deleted_at IS NULL
        LIMIT 1
      `) as StudentRow[];

      const existing = rows[0];
      if (!existing) {
        throw new AuthorizationError("Student not found", "NOT_FOUND");
      }

      await this.assertSectionAccess(existing.section_id, actor, q);

      const nextName = updates.name !== undefined ? updates.name.trim() : existing.name;
      const nextRoll =
        updates.rollNumber !== undefined ? updates.rollNumber.trim() : existing.roll_number;
      let nextEmail = existing.email;

      if (updates.email !== undefined) {
        const candidateEmail = updates.email.trim().toLowerCase();
        if (candidateEmail !== existing.email.toLowerCase()) {
          if (existing.user_id) {
            throw new DomainError("Cannot change email on an already linked student account", 409);
          }
          nextEmail = candidateEmail;
        }
      }

      if (nextRoll.toLowerCase() !== existing.roll_number.toLowerCase()) {
        const dupRoll = (await q<Array<{ id: string }>>`
          SELECT id FROM public.students
          WHERE section_id = ${existing.section_id}
            AND LOWER(roll_number) = LOWER(${nextRoll})
            AND id <> ${existing.id}
            AND deleted_at IS NULL
          LIMIT 1
        `) as Array<{ id: string }>;
        if (dupRoll.length > 0) {
          throw new DomainError(
            `Roll number "${nextRoll}" is already enrolled in this section`,
            409,
          );
        }
      }

      const updatedRows = (await q<StudentRow[]>`
        UPDATE public.students
        SET
          name = ${nextName},
          roll_number = ${nextRoll},
          email = ${nextEmail},
          updated_at = NOW()
        WHERE id = ${existing.id}
          AND institution_id = ${institutionId}
        RETURNING
          id, user_id, institution_id, section_id, name, roll_number, email,
          project_group_id, created_at, updated_at, deleted_at
      `) as StudentRow[];

      const updated = updatedRows[0];
      if (!updated) throw new Error("Failed to update student");

      await this.logActivity(
        q,
        institutionId,
        actor.id,
        "Student Updated",
        `Updated details for ${updated.name}.`,
        "student",
      );

      return mapStudent(updated);
    });
  }

  public async deleteStudent(studentId: string, actor: User): Promise<boolean> {
    const institutionId = requireInstitutionId(actor);

    return sql.begin(async (tx) => {
      const q = tx as unknown as QueryClient;
      const rows = (await q<StudentRow[]>`
        SELECT
          st.id, st.user_id, st.institution_id, st.section_id, st.name, st.roll_number, st.email,
          st.project_group_id, st.created_at, st.updated_at, st.deleted_at
        FROM public.students st
        WHERE st.id = ${studentId}
          AND st.institution_id = ${institutionId}
          AND st.deleted_at IS NULL
        LIMIT 1
      `) as StudentRow[];

      const existing = rows[0];
      if (!existing) {
        throw new AuthorizationError("Student not found", "NOT_FOUND");
      }

      await this.assertSectionAccess(existing.section_id, actor, q);

      await q`
        UPDATE public.students
        SET deleted_at = NOW(), project_group_id = NULL, updated_at = NOW()
        WHERE id = ${existing.id} AND institution_id = ${institutionId}
      `;

      await q`
        UPDATE public.marks
        SET deleted_at = NOW(), updated_at = NOW()
        WHERE student_id = ${existing.id} AND institution_id = ${institutionId} AND deleted_at IS NULL
      `;

      await q`
        UPDATE public.assignment_submissions
        SET deleted_at = NOW(), updated_at = NOW()
        WHERE student_id = ${existing.id} AND institution_id = ${institutionId} AND deleted_at IS NULL
      `;

      await q`
        UPDATE public.group_requests
        SET deleted_at = NOW(), updated_at = NOW()
        WHERE student_id = ${existing.id} AND institution_id = ${institutionId} AND deleted_at IS NULL
      `;

      await q`
        UPDATE public.marks_reconciliation_alerts
        SET status = 'DISMISSED', resolved_at = NOW(), resolved_by = ${actor.id}, updated_at = NOW()
        WHERE student_id = ${existing.id} AND institution_id = ${institutionId} AND status = 'ACTIVE'
      `;

      // Scrub deleted student from any project groups in that section
      const groupRows = (await q<ProjectGroupRow[]>`
        SELECT id, members FROM public.project_groups
        WHERE section_id = ${existing.section_id}
          AND institution_id = ${institutionId}
          AND deleted_at IS NULL
      `) as ProjectGroupRow[];

      for (const grp of groupRows) {
        const members = parseJsonArray<ProjectGroupMember>(grp.members);
        const filtered = members.filter((m) => m.studentId !== existing.id);
        if (filtered.length !== members.length) {
          await q`
            UPDATE public.project_groups
            SET members = ${JSON.stringify(filtered)}::jsonb, updated_at = NOW()
            WHERE id = ${grp.id}
          `;
        }
      }

      await this.logActivity(
        q,
        institutionId,
        actor.id,
        "Student Removed",
        `Removed student ${existing.name} from records.`,
        "student",
      );

      return true;
    });
  }

  // --- Marks ---
  public async getMarks(sectionId: string, actor: User): Promise<StudentMarks[]> {
    const institutionId = requireInstitutionId(actor);
    if (actor.role !== "teacher" && actor.role !== "admin") {
      throw new AuthorizationError("Forbidden", "FORBIDDEN");
    }

    const rows = (await sql<
      Array<{
        section_exists: boolean;
        section_institution_id: string | null;
        section_teacher_id: string | null;
        marks_json: MarksRow[] | string;
      }>
    >`
      WITH target_sec AS (
        SELECT id, institution_id, teacher_id
        FROM public.sections
        WHERE id = ${sectionId}
          AND deleted_at IS NULL
        LIMIT 1
      ),
      authorized_sec AS (
        SELECT id
        FROM target_sec
        WHERE institution_id = ${institutionId}
          AND (${actor.role === "admin"} OR teacher_id = ${actor.id})
      )
      SELECT
        EXISTS (SELECT 1 FROM target_sec) AS section_exists,
        (SELECT institution_id FROM target_sec LIMIT 1) AS section_institution_id,
        (SELECT teacher_id FROM target_sec LIMIT 1) AS section_teacher_id,
        COALESCE(
          (
            SELECT jsonb_agg(sub.row_data ORDER BY sub.roll_number ASC)
            FROM (
              SELECT
                st.roll_number,
                jsonb_build_object(
                  'id', m.id,
                  'institution_id', m.institution_id,
                  'section_id', m.section_id,
                  'student_id', m.student_id,
                  'internal_marks', m.internal_marks,
                  'lab_record_marks', m.lab_record_marks,
                  'practical_marks', m.practical_marks,
                  'project_marks', m.project_marks,
                  'assignment_marks', m.assignment_marks,
                  'total', m.total,
                  'max_total', m.max_total,
                  'updated_by', m.updated_by,
                  'updated_at', m.updated_at,
                  'deleted_at', m.deleted_at
                ) AS row_data
              FROM public.marks m
              JOIN public.students st ON st.id = m.student_id
              WHERE EXISTS (SELECT 1 FROM authorized_sec)
                AND m.section_id = ${sectionId}
                AND m.institution_id = ${institutionId}
                AND m.deleted_at IS NULL
                AND st.deleted_at IS NULL
            ) sub
          ),
          '[]'::jsonb
        ) AS marks_json
    `) as Array<{
      section_exists: boolean;
      section_institution_id: string | null;
      section_teacher_id: string | null;
      marks_json: MarksRow[] | string;
    }>;

    const result = rows[0];
    if (!result || !result.section_exists) {
      throw new AuthorizationError("Section not found", "NOT_FOUND");
    }
    if (result.section_institution_id !== institutionId) {
      throw new AuthorizationError("Access denied across institutions", "FORBIDDEN");
    }
    if (actor.role === "teacher" && result.section_teacher_id !== actor.id) {
      throw new AuthorizationError("Access denied: you do not own this section", "FORBIDDEN");
    }

    return parseJsonArray<MarksRow>(result.marks_json).map(mapMarks);
  }

  public async getStudentMarks(
    studentId: string,
    actor: User,
    preloadedStudent?: Student | null,
  ): Promise<StudentMarks | null> {
    const institutionId = requireInstitutionId(actor);
    const student =
      actor.role === "student" &&
      preloadedStudent &&
      preloadedStudent.id === studentId &&
      preloadedStudent.userId === actor.id &&
      preloadedStudent.institutionId === institutionId &&
      !preloadedStudent.deletedAt
        ? preloadedStudent
        : await this.getStudentByIdForActor(studentId, actor);

    const rows = (await sql<MarksRow[]>`
      SELECT
        id, institution_id, section_id, student_id,
        internal_marks, lab_record_marks, practical_marks, project_marks,
        assignment_marks, total, max_total, updated_by, updated_at, deleted_at
      FROM public.marks
      WHERE student_id = ${student.id}
        AND institution_id = ${institutionId}
        AND deleted_at IS NULL
      LIMIT 1
    `) as MarksRow[];

    return rows[0] ? mapMarks(rows[0]) : null;
  }

  private async upsertMarksTx(
    q: QueryClient,
    studentId: string,
    rawPatch: unknown,
    actor: User,
  ): Promise<StudentMarks> {
    const institutionId = requireInstitutionId(actor);
    const parsed = UpdateStudentMarksSchema.safeParse(rawPatch);
    if (!parsed.success) {
      throw new DomainError(parsed.error.issues[0]?.message || "Invalid marks payload", 400);
    }

    const patch = parsed.data;

    const studentRows = (await q<StudentRow[]>`
      SELECT
        st.id, st.user_id, st.institution_id, st.section_id, st.name, st.roll_number, st.email,
        st.project_group_id, st.created_at, st.updated_at, st.deleted_at
      FROM public.students st
      JOIN public.sections sec ON sec.id = st.section_id
      WHERE st.id = ${studentId}
        AND st.institution_id = ${institutionId}
        AND sec.institution_id = ${institutionId}
        AND st.deleted_at IS NULL
        AND sec.deleted_at IS NULL
      LIMIT 1
    `) as StudentRow[];

    const student = studentRows[0];
    if (!student) {
      throw new AuthorizationError("Student not found", "NOT_FOUND");
    }

    await this.assertSectionAccess(student.section_id, actor, q);

    const currentRows = (await q<MarksRow[]>`
      SELECT
        id, institution_id, section_id, student_id,
        internal_marks, lab_record_marks, practical_marks, project_marks,
        assignment_marks, total, max_total, updated_by, updated_at, deleted_at
      FROM public.marks
      WHERE student_id = ${student.id}
        AND institution_id = ${institutionId}
      LIMIT 1
    `) as MarksRow[];

    const curr = currentRows[0];
    const nextInternal = patch.internalMarks ?? Number(curr?.internal_marks ?? 0);
    const nextLab = patch.labRecordMarks ?? Number(curr?.lab_record_marks ?? 0);
    const nextPractical = patch.practicalMarks ?? Number(curr?.practical_marks ?? 0);
    const nextProject = patch.projectMarks ?? Number(curr?.project_marks ?? 0);
    const nextAssignment = patch.assignmentMarks ?? Number(curr?.assignment_marks ?? 0);

    const markId = curr?.id || `mark_${crypto.randomUUID()}`;
    const upserted = (await q<MarksRow[]>`
      INSERT INTO public.marks (
        id, institution_id, section_id, student_id,
        internal_marks, lab_record_marks, practical_marks, project_marks, assignment_marks,
        max_total, updated_by, deleted_at, created_at, updated_at
      )
      VALUES (
        ${markId},
        ${institutionId},
        ${student.section_id},
        ${student.id},
        ${nextInternal},
        ${nextLab},
        ${nextPractical},
        ${nextProject},
        ${nextAssignment},
        80,
        ${actor.id},
        NULL,
        NOW(),
        NOW()
      )
      ON CONFLICT (student_id) DO UPDATE SET
        internal_marks = EXCLUDED.internal_marks,
        lab_record_marks = EXCLUDED.lab_record_marks,
        practical_marks = EXCLUDED.practical_marks,
        project_marks = EXCLUDED.project_marks,
        assignment_marks = EXCLUDED.assignment_marks,
        updated_by = EXCLUDED.updated_by,
        deleted_at = NULL,
        updated_at = NOW()
      RETURNING
        id, institution_id, section_id, student_id,
        internal_marks, lab_record_marks, practical_marks, project_marks,
        assignment_marks, total, max_total, updated_by, updated_at, deleted_at
    `) as MarksRow[];

    // Only auto-resolve legacy reconciliation alerts when assignment/gradebook marks are positive
    // and the underlying submission has not opted into explicit per-submission grading.
    if (
      patch.assignmentMarks !== undefined ||
      nextInternal + nextLab + nextPractical + nextProject + nextAssignment > 0
    ) {
      await q`
        UPDATE public.marks_reconciliation_alerts a
        SET status = 'RESOLVED', resolved_at = NOW(), resolved_by = ${actor.id}, updated_at = NOW()
        WHERE a.student_id = ${student.id}
          AND a.institution_id = ${institutionId}
          AND a.status = 'ACTIVE'
          AND EXISTS (
            SELECT 1 FROM public.assignment_submissions s
            WHERE s.id = a.submission_id
              AND s.graded_marks IS NULL
              AND s.deleted_at IS NULL
          )
      `;
    }

    await this.logActivity(
      q,
      institutionId,
      actor.id,
      "Marks Updated",
      `Updated marks for student ${student.name}.`,
      "marks",
    );

    const updated = upserted[0];
    if (!updated) throw new Error("Failed to save marks");
    return mapMarks(updated);
  }

  public async updateStudentMarks(
    studentId: string,
    marksPatch: unknown,
    actor: User,
  ): Promise<StudentMarks> {
    return sql.begin(async (tx) => {
      return this.upsertMarksTx(tx as unknown as QueryClient, studentId, marksPatch, actor);
    });
  }

  public async bulkUpdateMarks(
    updates: Array<{ studentId: string; marks: unknown }>,
    actor: User,
  ): Promise<StudentMarks[]> {
    if (updates.length === 0) return [];
    const institutionId = requireInstitutionId(actor);

    // 1. Validate every patch upfront before touching Postgres
    const parsedItems = updates.map((item) => {
      const parsed = UpdateStudentMarksSchema.safeParse(item.marks);
      if (!parsed.success) {
        throw new DomainError(parsed.error.issues[0]?.message || "Invalid marks payload", 400);
      }
      return { studentId: item.studentId, patch: parsed.data };
    });

    // Preserve last patch per student while maintaining request order for return array
    const uniqueStudentIds = Array.from(new Set(parsedItems.map((i) => i.studentId)));

    return sql.begin(async (tx) => {
      const q = tx as unknown as QueryClient;

      // 2. Single query to load and verify all referenced students
      const studentRows = (await q<StudentRow[]>`
        SELECT
          st.id, st.user_id, st.institution_id, st.section_id, st.name, st.roll_number, st.email,
          st.project_group_id, st.created_at, st.updated_at, st.deleted_at
        FROM public.students st
        JOIN public.sections sec ON sec.id = st.section_id
        WHERE st.id = ANY(${uniqueStudentIds}::text[])
          AND st.institution_id = ${institutionId}
          AND sec.institution_id = ${institutionId}
          AND st.deleted_at IS NULL
          AND sec.deleted_at IS NULL
      `) as StudentRow[];

      const studentById = new Map<string, StudentRow>();
      const sectionIds = new Set<string>();
      for (const s of studentRows) {
        studentById.set(s.id, s);
        sectionIds.add(s.section_id);
      }

      for (const sid of uniqueStudentIds) {
        if (!studentById.has(sid)) {
          throw new AuthorizationError("Student not found", "NOT_FOUND");
        }
      }

      // 3. Verify section access once per distinct section
      for (const secId of sectionIds) {
        await this.assertSectionAccess(secId, actor, q);
      }

      // 4. Single query to load existing marks for all referenced students
      const currentRows = (await q<MarksRow[]>`
        SELECT
          id, institution_id, section_id, student_id,
          internal_marks, lab_record_marks, practical_marks, project_marks,
          assignment_marks, total, max_total, updated_by, updated_at, deleted_at
        FROM public.marks
        WHERE student_id = ANY(${uniqueStudentIds}::text[])
          AND institution_id = ${institutionId}
      `) as MarksRow[];

      const marksByStudent = new Map<string, MarksRow>();
      for (const m of currentRows) {
        marksByStudent.set(m.student_id, m);
      }

      // 5. Merge patches in memory (supports duplicate studentIds in one batch sequentially)
      const finalRowsByStudent = new Map<
        string,
        {
          markId: string;
          sectionId: string;
          studentId: string;
          internal: number;
          lab: number;
          practical: number;
          project: number;
          assignment: number;
          shouldResolveAlerts: boolean;
        }
      >();

      for (const { studentId, patch } of parsedItems) {
        const student = studentById.get(studentId)!;
        const prev = finalRowsByStudent.get(studentId);
        const curr = marksByStudent.get(studentId);

        const nextInternal =
          patch.internalMarks ?? prev?.internal ?? Number(curr?.internal_marks ?? 0);
        const nextLab = patch.labRecordMarks ?? prev?.lab ?? Number(curr?.lab_record_marks ?? 0);
        const nextPractical =
          patch.practicalMarks ?? prev?.practical ?? Number(curr?.practical_marks ?? 0);
        const nextProject = patch.projectMarks ?? prev?.project ?? Number(curr?.project_marks ?? 0);
        const nextAssignment =
          patch.assignmentMarks ?? prev?.assignment ?? Number(curr?.assignment_marks ?? 0);

        const shouldResolve =
          Boolean(prev?.shouldResolveAlerts) ||
          patch.assignmentMarks !== undefined ||
          nextInternal + nextLab + nextPractical + nextProject + nextAssignment > 0;

        finalRowsByStudent.set(studentId, {
          markId: prev?.markId ?? curr?.id ?? `mark_${crypto.randomUUID()}`,
          sectionId: student.section_id,
          studentId,
          internal: nextInternal,
          lab: nextLab,
          practical: nextPractical,
          project: nextProject,
          assignment: nextAssignment,
          shouldResolveAlerts: shouldResolve,
        });
      }

      const batch = Array.from(finalRowsByStudent.values());
      const markIds = batch.map((b) => b.markId);
      const secIds = batch.map((b) => b.sectionId);
      const stuIds = batch.map((b) => b.studentId);
      const internals = batch.map((b) => b.internal);
      const labs = batch.map((b) => b.lab);
      const practicals = batch.map((b) => b.practical);
      const projects = batch.map((b) => b.project);
      const assignments = batch.map((b) => b.assignment);

      // 6. Single batched upsert via unnest()
      const upsertedRows = (await q<MarksRow[]>`
        INSERT INTO public.marks (
          id, institution_id, section_id, student_id,
          internal_marks, lab_record_marks, practical_marks, project_marks, assignment_marks,
          max_total, updated_by, deleted_at, created_at, updated_at
        )
        SELECT
          u.id,
          ${institutionId},
          u.section_id,
          u.student_id,
          u.internal_marks,
          u.lab_record_marks,
          u.practical_marks,
          u.project_marks,
          u.assignment_marks,
          80,
          ${actor.id},
          NULL,
          NOW(),
          NOW()
        FROM unnest(
          ${markIds}::text[],
          ${secIds}::text[],
          ${stuIds}::text[],
          ${internals}::numeric[],
          ${labs}::numeric[],
          ${practicals}::numeric[],
          ${projects}::numeric[],
          ${assignments}::numeric[]
        ) AS u(
          id, section_id, student_id,
          internal_marks, lab_record_marks, practical_marks, project_marks, assignment_marks
        )
        ON CONFLICT (student_id) DO UPDATE SET
          internal_marks = EXCLUDED.internal_marks,
          lab_record_marks = EXCLUDED.lab_record_marks,
          practical_marks = EXCLUDED.practical_marks,
          project_marks = EXCLUDED.project_marks,
          assignment_marks = EXCLUDED.assignment_marks,
          updated_by = EXCLUDED.updated_by,
          deleted_at = NULL,
          updated_at = NOW()
        RETURNING
          id, institution_id, section_id, student_id,
          internal_marks, lab_record_marks, practical_marks, project_marks,
          assignment_marks, total, max_total, updated_by, updated_at, deleted_at
      `) as MarksRow[];

      const upsertedMap = new Map<string, StudentMarks>();
      for (const row of upsertedRows) {
        upsertedMap.set(row.student_id, mapMarks(row));
      }

      // 7. Single batched reconciliation alert resolution for qualifying students
      const resolveStudentIds = batch.filter((b) => b.shouldResolveAlerts).map((b) => b.studentId);
      if (resolveStudentIds.length > 0) {
        await q`
          UPDATE public.marks_reconciliation_alerts a
          SET status = 'RESOLVED', resolved_at = NOW(), resolved_by = ${actor.id}, updated_at = NOW()
          WHERE a.student_id = ANY(${resolveStudentIds}::text[])
            AND a.institution_id = ${institutionId}
            AND a.status = 'ACTIVE'
            AND EXISTS (
              SELECT 1 FROM public.assignment_submissions s
              WHERE s.id = a.submission_id
                AND s.graded_marks IS NULL
                AND s.deleted_at IS NULL
            )
        `;
      }

      await this.logActivity(
        q,
        institutionId,
        actor.id,
        "Marks Updated",
        `Bulk updated marks for ${batch.length} student(s).`,
        "marks",
      );

      return parsedItems.map((i) => upsertedMap.get(i.studentId)!);
    });
  }

  /**
   * Loads section metadata, students, marks, and project groups with a single
   * authorization check and single Postgres CTE round-trip (1 query instead of 4 across 2 RTTs).
   */
  public async getSectionSpreadsheetBundle(
    sectionId: string,
    actor: User,
  ): Promise<{
    section: Section;
    students: Student[];
    marksList: StudentMarks[];
    groups: ProjectGroup[];
  }> {
    const institutionId = requireInstitutionId(actor);
    if (actor.role !== "teacher" && actor.role !== "admin") {
      throw new AuthorizationError("Forbidden", "FORBIDDEN");
    }

    const rows = (await sql<
      Array<{
        section_row: SectionRow | string | null;
        students_json: StudentRow[] | string;
        marks_json: MarksRow[] | string;
        groups_json: ProjectGroupRow[] | string;
      }>
    >`
      WITH target_sec AS (
        SELECT
          id, institution_id, section_name, course_name, academic_year,
          teacher_id, created_at, updated_at, deleted_at
        FROM public.sections
        WHERE id = ${sectionId}
          AND deleted_at IS NULL
        LIMIT 1
      ),
      authorized_sec AS (
        SELECT id
        FROM target_sec
        WHERE institution_id = ${institutionId}
          AND (${actor.role === "admin"} OR teacher_id = ${actor.id})
      )
      SELECT
        (
          SELECT jsonb_build_object(
            'id', s.id,
            'institution_id', s.institution_id,
            'section_name', s.section_name,
            'course_name', s.course_name,
            'academic_year', s.academic_year,
            'teacher_id', s.teacher_id,
            'created_at', s.created_at,
            'updated_at', s.updated_at,
            'deleted_at', s.deleted_at
          )
          FROM target_sec s
          LIMIT 1
        ) AS section_row,
        COALESCE(
          (
            SELECT jsonb_agg(sub.row_data ORDER BY sub.roll_number ASC, sub.created_at ASC)
            FROM (
              SELECT
                st.roll_number,
                st.created_at,
                jsonb_build_object(
                  'id', st.id,
                  'user_id', st.user_id,
                  'institution_id', st.institution_id,
                  'section_id', st.section_id,
                  'name', st.name,
                  'roll_number', st.roll_number,
                  'email', st.email,
                  'project_group_id', st.project_group_id,
                  'created_at', st.created_at,
                  'updated_at', st.updated_at,
                  'deleted_at', st.deleted_at
                ) AS row_data
              FROM public.students st
              WHERE EXISTS (SELECT 1 FROM authorized_sec)
                AND st.section_id = ${sectionId}
                AND st.institution_id = ${institutionId}
                AND st.deleted_at IS NULL
            ) sub
          ),
          '[]'::jsonb
        ) AS students_json,
        COALESCE(
          (
            SELECT jsonb_agg(sub.row_data ORDER BY sub.roll_number ASC)
            FROM (
              SELECT
                st.roll_number,
                jsonb_build_object(
                  'id', m.id,
                  'institution_id', m.institution_id,
                  'section_id', m.section_id,
                  'student_id', m.student_id,
                  'internal_marks', m.internal_marks,
                  'lab_record_marks', m.lab_record_marks,
                  'practical_marks', m.practical_marks,
                  'project_marks', m.project_marks,
                  'assignment_marks', m.assignment_marks,
                  'total', m.total,
                  'max_total', m.max_total,
                  'updated_by', m.updated_by,
                  'updated_at', m.updated_at,
                  'deleted_at', m.deleted_at
                ) AS row_data
              FROM public.marks m
              JOIN public.students st ON st.id = m.student_id
              WHERE EXISTS (SELECT 1 FROM authorized_sec)
                AND m.section_id = ${sectionId}
                AND m.institution_id = ${institutionId}
                AND m.deleted_at IS NULL
                AND st.deleted_at IS NULL
            ) sub
          ),
          '[]'::jsonb
        ) AS marks_json,
        COALESCE(
          (
            SELECT jsonb_agg(sub.row_data ORDER BY sub.created_at DESC)
            FROM (
              SELECT
                g.created_at,
                jsonb_build_object(
                  'id', g.id,
                  'institution_id', g.institution_id,
                  'section_id', g.section_id,
                  'group_name', g.group_name,
                  'project_title', g.project_title,
                  'project_description', g.project_description,
                  'guide', g.guide,
                  'project_marks', g.project_marks,
                  'max_project_marks', g.max_project_marks,
                  'status', g.status,
                  'approved_by', g.approved_by,
                  'members', g.members,
                  'created_at', g.created_at,
                  'updated_at', g.updated_at,
                  'deleted_at', g.deleted_at
                ) AS row_data
              FROM public.project_groups g
              WHERE EXISTS (SELECT 1 FROM authorized_sec)
                AND g.institution_id = ${institutionId}
                AND g.section_id = ${sectionId}
                AND g.deleted_at IS NULL
            ) sub
          ),
          '[]'::jsonb
        ) AS groups_json
    `) as Array<{
      section_row: SectionRow | string | null;
      students_json: StudentRow[] | string;
      marks_json: MarksRow[] | string;
      groups_json: ProjectGroupRow[] | string;
    }>;

    const result = rows[0];
    const rawSec =
      typeof result?.section_row === "string"
        ? (JSON.parse(result.section_row) as SectionRow)
        : result?.section_row;
    if (!rawSec) {
      throw new AuthorizationError("Section not found", "NOT_FOUND");
    }
    if (rawSec.institution_id !== institutionId) {
      throw new AuthorizationError("Access denied across institutions", "FORBIDDEN");
    }
    if (actor.role === "teacher" && rawSec.teacher_id !== actor.id) {
      throw new AuthorizationError("Access denied: you do not own this section", "FORBIDDEN");
    }

    return {
      section: mapSection(rawSec),
      students: parseJsonArray<StudentRow>(result?.students_json ?? null).map(mapStudent),
      marksList: parseJsonArray<MarksRow>(result?.marks_json ?? null).map(mapMarks),
      groups: parseJsonArray<ProjectGroupRow>(result?.groups_json ?? null).map(mapProjectGroup),
    };
  }

  // --- Assignments ---
  public async getAssignments(
    actor: User,
    sectionId?: string,
    preloadedStudent?: Student | null,
  ): Promise<Assignment[]> {
    const institutionId = requireInstitutionId(actor);

    if (actor.role === "student") {
      const student = await this.resolveActiveStudent(actor, preloadedStudent);
      if (!student) {
        throw new AuthorizationError("Active student enrollment not found", "FORBIDDEN");
      }
      if (sectionId && sectionId !== student.sectionId) {
        throw new AuthorizationError("Access denied to another section", "FORBIDDEN");
      }
      const rows = (await sql<AssignmentRow[]>`
        SELECT
          id, institution_id, section_id, title, subject, description,
          deadline, status, created_by, created_at, updated_at, deleted_at
        FROM public.assignments
        WHERE institution_id = ${institutionId}
          AND section_id = ${student.sectionId}
          AND deleted_at IS NULL
        ORDER BY deadline ASC
      `) as AssignmentRow[];
      return rows.map(mapAssignment);
    }

    if (sectionId) {
      await this.assertSectionAccess(sectionId, actor);
      const rows = (await sql<AssignmentRow[]>`
        SELECT
          id, institution_id, section_id, title, subject, description,
          deadline, status, created_by, created_at, updated_at, deleted_at
        FROM public.assignments
        WHERE institution_id = ${institutionId}
          AND section_id = ${sectionId}
          AND deleted_at IS NULL
        ORDER BY deadline ASC
      `) as AssignmentRow[];
      return rows.map(mapAssignment);
    }

    if (actor.role === "admin") {
      const rows = (await sql<AssignmentRow[]>`
        SELECT
          a.id, a.institution_id, a.section_id, a.title, a.subject, a.description,
          a.deadline, a.status, a.created_by, a.created_at, a.updated_at, a.deleted_at
        FROM public.assignments a
        JOIN public.sections s ON s.id = a.section_id
        WHERE a.institution_id = ${institutionId}
          AND a.deleted_at IS NULL
          AND s.deleted_at IS NULL
        ORDER BY a.deadline ASC
      `) as AssignmentRow[];
      return rows.map(mapAssignment);
    }

    const rows = (await sql<AssignmentRow[]>`
      SELECT
        a.id, a.institution_id, a.section_id, a.title, a.subject, a.description,
        a.deadline, a.status, a.created_by, a.created_at, a.updated_at, a.deleted_at
      FROM public.assignments a
      JOIN public.sections s ON s.id = a.section_id
      WHERE a.institution_id = ${institutionId}
        AND s.teacher_id = ${actor.id}
        AND a.deleted_at IS NULL
        AND s.deleted_at IS NULL
      ORDER BY a.deadline ASC
    `) as AssignmentRow[];
    return rows.map(mapAssignment);
  }

  public async getAssignmentById(
    assignmentId: string,
    institutionId: string,
  ): Promise<Assignment | null> {
    const rows = (await sql<AssignmentRow[]>`
      SELECT
        a.id, a.institution_id, a.section_id, a.title, a.subject, a.description,
        a.deadline, a.status, a.created_by, a.created_at, a.updated_at, a.deleted_at
      FROM public.assignments a
      JOIN public.sections s ON s.id = a.section_id
      WHERE a.id = ${assignmentId}
        AND a.institution_id = ${institutionId}
        AND a.deleted_at IS NULL
        AND s.deleted_at IS NULL
      LIMIT 1
    `) as AssignmentRow[];

    return rows[0] ? mapAssignment(rows[0]) : null;
  }

  public async createAssignment(
    data: {
      title: string;
      subject: string;
      description: string;
      sectionId: string;
      deadline: string;
    },
    actor: User,
  ): Promise<Assignment> {
    const institutionId = requireInstitutionId(actor);

    return sql.begin(async (tx) => {
      const q = tx as unknown as QueryClient;
      await this.assertSectionAccess(data.sectionId, actor, q);

      const id = `asg_${crypto.randomUUID()}`;
      const rows = (await q<AssignmentRow[]>`
        INSERT INTO public.assignments (
          id, institution_id, section_id, title, subject, description,
          deadline, created_by, status, created_at, updated_at
        )
        VALUES (
          ${id},
          ${institutionId},
          ${data.sectionId},
          ${data.title.trim()},
          ${data.subject.trim()},
          ${data.description.trim()},
          ${data.deadline.trim()},
          ${actor.name},
          'Active',
          NOW(),
          NOW()
        )
        RETURNING
          id, institution_id, section_id, title, subject, description,
          deadline, status, created_by, created_at, updated_at, deleted_at
      `) as AssignmentRow[];

      const created = rows[0];
      if (!created) throw new Error("Failed to create assignment");

      await this.logActivity(
        q,
        institutionId,
        actor.id,
        "Assignment Published",
        `Published "${created.title}" (${created.subject}).`,
        "assignment",
      );

      return mapAssignment(created);
    });
  }

  public async updateAssignment(
    assignmentId: string,
    data: {
      title?: string | undefined;
      subject?: string | undefined;
      description?: string | undefined;
      sectionId?: string | undefined;
      deadline?: string | undefined;
      status?: "Active" | "Closed" | undefined;
    },
    actor: User,
  ): Promise<Assignment> {
    const institutionId = requireInstitutionId(actor);

    return sql.begin(async (tx) => {
      const q = tx as unknown as QueryClient;
      const rows = (await q<AssignmentRow[]>`
        SELECT
          id, institution_id, section_id, title, subject, description,
          deadline, status, created_by, created_at, updated_at, deleted_at
        FROM public.assignments
        WHERE id = ${assignmentId}
          AND institution_id = ${institutionId}
          AND deleted_at IS NULL
        LIMIT 1
      `) as AssignmentRow[];

      const existing = rows[0];
      if (!existing) {
        throw new AuthorizationError("Assignment not found", "NOT_FOUND");
      }

      await this.assertSectionAccess(existing.section_id, actor, q);
      const nextSectionId =
        data.sectionId !== undefined ? data.sectionId.trim() : existing.section_id;
      if (nextSectionId !== existing.section_id) {
        await this.assertSectionAccess(nextSectionId, actor, q);
      }

      const nextTitle = data.title !== undefined ? data.title.trim() : existing.title;
      const nextSubject = data.subject !== undefined ? data.subject.trim() : existing.subject;
      const nextDescription =
        data.description !== undefined ? data.description.trim() : existing.description;
      const nextDeadline = data.deadline !== undefined ? data.deadline.trim() : existing.deadline;
      const nextStatus = data.status !== undefined ? data.status : existing.status;

      const updatedRows = (await q<AssignmentRow[]>`
        UPDATE public.assignments
        SET
          title = ${nextTitle},
          subject = ${nextSubject},
          description = ${nextDescription},
          section_id = ${nextSectionId},
          deadline = ${nextDeadline},
          status = ${nextStatus},
          updated_at = NOW()
        WHERE id = ${existing.id}
          AND institution_id = ${institutionId}
          AND deleted_at IS NULL
        RETURNING
          id, institution_id, section_id, title, subject, description,
          deadline, status, created_by, created_at, updated_at, deleted_at
      `) as AssignmentRow[];

      const updated = updatedRows[0];
      if (!updated) throw new Error("Failed to update assignment");

      await this.logActivity(
        q,
        institutionId,
        actor.id,
        "Assignment Updated",
        `Updated assignment "${updated.title}".`,
        "assignment",
      );

      return mapAssignment(updated);
    });
  }

  public async deleteAssignment(assignmentId: string, actor: User): Promise<boolean> {
    const institutionId = requireInstitutionId(actor);

    return sql.begin(async (tx) => {
      const q = tx as unknown as QueryClient;
      const rows = (await q<AssignmentRow[]>`
        SELECT
          id, institution_id, section_id, title, subject, description,
          deadline, status, created_by, created_at, updated_at, deleted_at
        FROM public.assignments
        WHERE id = ${assignmentId}
          AND institution_id = ${institutionId}
          AND deleted_at IS NULL
        LIMIT 1
      `) as AssignmentRow[];

      const existing = rows[0];
      if (!existing) {
        throw new AuthorizationError("Assignment not found", "NOT_FOUND");
      }

      await this.assertSectionAccess(existing.section_id, actor, q);

      await q`
        UPDATE public.assignments
        SET deleted_at = NOW(), updated_at = NOW()
        WHERE id = ${existing.id} AND institution_id = ${institutionId}
      `;

      // Dismiss active reconciliation alerts and cancel queued jobs for the deleted assignment
      await q`
        UPDATE public.marks_reconciliation_alerts
        SET status = 'DISMISSED', resolved_at = NOW(), resolved_by = ${actor.id}, updated_at = NOW()
        WHERE assignment_id = ${existing.id}
          AND institution_id = ${institutionId}
          AND status = 'ACTIVE'
      `;
      await q`
        UPDATE public.verification_jobs
        SET status = 'COMPLETED', completed_at = NOW(), error_message = 'Skipped: assignment deleted', updated_at = NOW()
        WHERE assignment_id = ${existing.id}
          AND institution_id = ${institutionId}
          AND status IN ('PENDING', 'QUEUED')
      `;

      await this.logActivity(
        q,
        institutionId,
        actor.id,
        "Assignment Deleted",
        `Deleted assignment "${existing.title}".`,
        "assignment",
      );

      return true;
    });
  }

  // --- Project Groups & Proposals ---
  private async validateSameSectionMembers(
    q: QueryClient,
    sectionId: string,
    institutionId: string,
    studentIds: string[],
  ): Promise<StudentRow[]> {
    const uniqueIds = Array.from(new Set(studentIds.filter(Boolean)));
    if (uniqueIds.length === 0) return [];

    const rows = (await q<StudentRow[]>`
      SELECT
        id, user_id, institution_id, section_id, name, roll_number, email,
        project_group_id, created_at, updated_at, deleted_at
      FROM public.students
      WHERE id = ANY(${uniqueIds})
        AND section_id = ${sectionId}
        AND institution_id = ${institutionId}
        AND deleted_at IS NULL
    `) as StudentRow[];

    if (rows.length !== uniqueIds.length) {
      throw new DomainError(
        "All project group members must be active students in the same section",
        400,
      );
    }

    return rows;
  }

  public async getProjectGroups(
    actor: User,
    sectionId?: string,
    preloadedStudent?: Student | null,
  ): Promise<ProjectGroup[]> {
    const institutionId = requireInstitutionId(actor);

    if (actor.role === "student") {
      const student = await this.resolveActiveStudent(actor, preloadedStudent);
      if (!student) {
        throw new AuthorizationError("Active student enrollment not found", "FORBIDDEN");
      }
      if (sectionId && sectionId !== student.sectionId) {
        throw new AuthorizationError("Access denied to another section", "FORBIDDEN");
      }
      const rows = (await sql<ProjectGroupRow[]>`
        SELECT
          id, institution_id, section_id, group_name, project_title, project_description,
          guide, project_marks, max_project_marks, status, approved_by, members,
          created_at, updated_at, deleted_at
        FROM public.project_groups
        WHERE institution_id = ${institutionId}
          AND section_id = ${student.sectionId}
          AND deleted_at IS NULL
        ORDER BY created_at DESC
      `) as ProjectGroupRow[];
      return rows.map(mapProjectGroup);
    }

    if (sectionId) {
      await this.assertSectionAccess(sectionId, actor);
      const rows = (await sql<ProjectGroupRow[]>`
        SELECT
          id, institution_id, section_id, group_name, project_title, project_description,
          guide, project_marks, max_project_marks, status, approved_by, members,
          created_at, updated_at, deleted_at
        FROM public.project_groups
        WHERE institution_id = ${institutionId}
          AND section_id = ${sectionId}
          AND deleted_at IS NULL
        ORDER BY created_at DESC
      `) as ProjectGroupRow[];
      return rows.map(mapProjectGroup);
    }

    if (actor.role === "admin") {
      const rows = (await sql<ProjectGroupRow[]>`
        SELECT
          g.id, g.institution_id, g.section_id, g.group_name, g.project_title, g.project_description,
          g.guide, g.project_marks, g.max_project_marks, g.status, g.approved_by, g.members,
          g.created_at, g.updated_at, g.deleted_at
        FROM public.project_groups g
        JOIN public.sections s ON s.id = g.section_id
        WHERE g.institution_id = ${institutionId}
          AND g.deleted_at IS NULL
          AND s.deleted_at IS NULL
        ORDER BY g.created_at DESC
      `) as ProjectGroupRow[];
      return rows.map(mapProjectGroup);
    }

    const rows = (await sql<ProjectGroupRow[]>`
      SELECT
        g.id, g.institution_id, g.section_id, g.group_name, g.project_title, g.project_description,
        g.guide, g.project_marks, g.max_project_marks, g.status, g.approved_by, g.members,
        g.created_at, g.updated_at, g.deleted_at
      FROM public.project_groups g
      JOIN public.sections s ON s.id = g.section_id
      WHERE g.institution_id = ${institutionId}
        AND s.teacher_id = ${actor.id}
        AND g.deleted_at IS NULL
        AND s.deleted_at IS NULL
      ORDER BY g.created_at DESC
    `) as ProjectGroupRow[];
    return rows.map(mapProjectGroup);
  }

  public async createProjectGroup(
    data: {
      groupName: string;
      projectTitle: string;
      sectionId: string;
      projectDescription?: string | undefined;
      guide?: string | undefined;
      memberStudentIds?: string[] | undefined;
    },
    actor: User,
  ): Promise<ProjectGroup> {
    const institutionId = requireInstitutionId(actor);

    return sql.begin(async (tx) => {
      const q = tx as unknown as QueryClient;
      await this.assertSectionAccess(data.sectionId, actor, q);

      const memberStudents = await this.validateSameSectionMembers(
        q,
        data.sectionId,
        institutionId,
        data.memberStudentIds ?? [],
      );
      const conflict = memberStudents.find((st) => Boolean(st.project_group_id));
      if (conflict) {
        throw new DomainError(
          `Student "${conflict.name}" is already assigned to another project group`,
          409,
        );
      }

      const members: ProjectGroupMember[] = memberStudents.map((st, idx) => ({
        studentId: st.id,
        studentName: st.name,
        rollNumber: st.roll_number,
        role: idx === 0 ? "Leader" : "Member",
      }));

      const groupId = `grp_${crypto.randomUUID()}`;
      const rows = (await q<ProjectGroupRow[]>`
        INSERT INTO public.project_groups (
          id, institution_id, section_id, group_name, project_title, project_description,
          guide, project_marks, max_project_marks, status, approved_by, members, created_at, updated_at
        )
        VALUES (
          ${groupId},
          ${institutionId},
          ${data.sectionId},
          ${data.groupName.trim()},
          ${data.projectTitle.trim()},
          ${data.projectDescription?.trim() || "Capstone engineering implementation"},
          ${data.guide?.trim() || actor.name},
          0,
          20,
          'In Progress',
          ${actor.name},
          ${JSON.stringify(members)}::jsonb,
          NOW(),
          NOW()
        )
        RETURNING
          id, institution_id, section_id, group_name, project_title, project_description,
          guide, project_marks, max_project_marks, status, approved_by, members,
          created_at, updated_at, deleted_at
      `) as ProjectGroupRow[];

      if (memberStudents.length > 0) {
        const ids = memberStudents.map((m) => m.id);
        await q`
          UPDATE public.students
          SET project_group_id = ${groupId}, updated_at = NOW()
          WHERE id = ANY(${ids})
            AND section_id = ${data.sectionId}
            AND institution_id = ${institutionId}
        `;
      }

      const created = rows[0];
      if (!created) throw new Error("Failed to create project group");

      await this.logActivity(
        q,
        institutionId,
        actor.id,
        "Group Created",
        `Created project team "${created.group_name}" for "${created.project_title}".`,
        "group",
      );

      return mapProjectGroup(created);
    });
  }

  public async updateProjectGroup(
    groupId: string,
    data: {
      groupName?: string | undefined;
      projectTitle?: string | undefined;
      projectDescription?: string | undefined;
      guide?: string | undefined;
      projectMarks?: number | undefined;
      status?: "In Progress" | "Completed" | "Pending Review" | undefined;
      memberStudentIds?: string[] | undefined;
    },
    actor: User,
  ): Promise<ProjectGroup> {
    const institutionId = requireInstitutionId(actor);

    return sql.begin(async (tx) => {
      const q = tx as unknown as QueryClient;
      const existingRows = (await q<ProjectGroupRow[]>`
        SELECT
          id, institution_id, section_id, group_name, project_title, project_description,
          guide, project_marks, max_project_marks, status, approved_by, members,
          created_at, updated_at, deleted_at
        FROM public.project_groups
        WHERE id = ${groupId}
          AND institution_id = ${institutionId}
          AND deleted_at IS NULL
        LIMIT 1
      `) as ProjectGroupRow[];

      const existing = existingRows[0];
      if (!existing) {
        throw new AuthorizationError("Project group not found", "NOT_FOUND");
      }

      await this.assertSectionAccess(existing.section_id, actor, q);

      if (
        data.projectMarks !== undefined &&
        (Number.isNaN(data.projectMarks) || data.projectMarks < 0 || data.projectMarks > 20)
      ) {
        throw new DomainError("Project marks must be between 0 and 20", 400);
      }

      let nextMembers = parseJsonArray<ProjectGroupMember>(existing.members);
      if (data.memberStudentIds !== undefined) {
        const memberStudents = await this.validateSameSectionMembers(
          q,
          existing.section_id,
          institutionId,
          data.memberStudentIds,
        );
        const conflict = memberStudents.find(
          (st) => st.project_group_id && st.project_group_id !== existing.id,
        );
        if (conflict) {
          throw new DomainError(
            `Student "${conflict.name}" is already assigned to another project group`,
            409,
          );
        }

        const existingRoleByStudent = new Map(
          nextMembers.map((m) => [m.studentId, m.role] as const),
        );
        nextMembers = memberStudents.map((st, idx) => ({
          studentId: st.id,
          studentName: st.name,
          rollNumber: st.roll_number,
          role: existingRoleByStudent.get(st.id) || (idx === 0 ? "Leader" : "Member"),
        }));
        if (nextMembers.length > 0 && !nextMembers.some((m) => m.role === "Leader")) {
          nextMembers[0] = { ...nextMembers[0]!, role: "Leader" };
        }

        const nextIds = memberStudents.map((s) => s.id);
        await q`
          UPDATE public.students
          SET project_group_id = NULL, updated_at = NOW()
          WHERE project_group_id = ${existing.id}
            AND section_id = ${existing.section_id}
            AND institution_id = ${institutionId}
            AND deleted_at IS NULL
            AND NOT (id = ANY(${nextIds}))
        `;
        if (nextIds.length > 0) {
          await q`
            UPDATE public.students
            SET project_group_id = ${existing.id}, updated_at = NOW()
            WHERE id = ANY(${nextIds})
              AND section_id = ${existing.section_id}
              AND institution_id = ${institutionId}
              AND deleted_at IS NULL
          `;
        }
      }

      const nextGroupName =
        data.groupName !== undefined ? data.groupName.trim() : existing.group_name;
      const nextProjectTitle =
        data.projectTitle !== undefined ? data.projectTitle.trim() : existing.project_title;
      const nextDescription =
        data.projectDescription !== undefined
          ? data.projectDescription.trim()
          : (existing.project_description ?? "");
      const nextGuide = data.guide !== undefined ? data.guide.trim() : existing.guide;
      const nextMarks =
        data.projectMarks !== undefined ? data.projectMarks : Number(existing.project_marks ?? 0);
      const nextStatus = data.status !== undefined ? data.status : existing.status;

      const updatedRows = (await q<ProjectGroupRow[]>`
        UPDATE public.project_groups
        SET
          group_name = ${nextGroupName},
          project_title = ${nextProjectTitle},
          project_description = ${nextDescription},
          guide = ${nextGuide},
          project_marks = ${nextMarks},
          status = ${nextStatus},
          members = ${JSON.stringify(nextMembers)}::jsonb,
          updated_at = NOW()
        WHERE id = ${existing.id}
          AND institution_id = ${institutionId}
          AND deleted_at IS NULL
        RETURNING
          id, institution_id, section_id, group_name, project_title, project_description,
          guide, project_marks, max_project_marks, status, approved_by, members,
          created_at, updated_at, deleted_at
      `) as ProjectGroupRow[];

      const updated = updatedRows[0];
      if (!updated) throw new Error("Failed to update project group");

      await this.logActivity(
        q,
        institutionId,
        actor.id,
        "Group Updated",
        `Updated project group "${updated.group_name}".`,
        "group",
      );

      return mapProjectGroup(updated);
    });
  }

  public async addProjectGroupMember(
    groupId: string,
    studentId: string,
    actor: User,
  ): Promise<ProjectGroup> {
    const institutionId = requireInstitutionId(actor);

    return sql.begin(async (tx) => {
      const q = tx as unknown as QueryClient;
      const existingRows = (await q<ProjectGroupRow[]>`
        SELECT
          id, institution_id, section_id, group_name, project_title, project_description,
          guide, project_marks, max_project_marks, status, approved_by, members,
          created_at, updated_at, deleted_at
        FROM public.project_groups
        WHERE id = ${groupId}
          AND institution_id = ${institutionId}
          AND deleted_at IS NULL
        LIMIT 1
      `) as ProjectGroupRow[];

      const existing = existingRows[0];
      if (!existing) {
        throw new AuthorizationError("Project group not found", "NOT_FOUND");
      }

      await this.assertSectionAccess(existing.section_id, actor, q);

      const memberStudents = await this.validateSameSectionMembers(
        q,
        existing.section_id,
        institutionId,
        [studentId],
      );
      const studentRow = memberStudents[0];
      if (!studentRow) {
        throw new DomainError("Student not found in section", 404);
      }
      if (studentRow.project_group_id && studentRow.project_group_id !== existing.id) {
        throw new DomainError(
          `Student "${studentRow.name}" is already assigned to another project group`,
          409,
        );
      }

      const members = parseJsonArray<ProjectGroupMember>(existing.members);
      if (members.some((m) => m.studentId === studentRow.id)) {
        throw new DomainError("Student is already a member of this group", 409);
      }

      const nextMembers: ProjectGroupMember[] = [
        ...members,
        {
          studentId: studentRow.id,
          studentName: studentRow.name,
          rollNumber: studentRow.roll_number,
          role: members.length === 0 ? "Leader" : "Member",
        },
      ];

      await q`
        UPDATE public.students
        SET project_group_id = ${existing.id}, updated_at = NOW()
        WHERE id = ${studentRow.id}
          AND section_id = ${existing.section_id}
          AND institution_id = ${institutionId}
          AND deleted_at IS NULL
      `;

      const updatedRows = (await q<ProjectGroupRow[]>`
        UPDATE public.project_groups
        SET members = ${JSON.stringify(nextMembers)}::jsonb, updated_at = NOW()
        WHERE id = ${existing.id}
          AND institution_id = ${institutionId}
          AND deleted_at IS NULL
        RETURNING
          id, institution_id, section_id, group_name, project_title, project_description,
          guide, project_marks, max_project_marks, status, approved_by, members,
          created_at, updated_at, deleted_at
      `) as ProjectGroupRow[];

      const updated = updatedRows[0];
      if (!updated) throw new Error("Failed to add member to project group");

      await this.logActivity(
        q,
        institutionId,
        actor.id,
        "Group Member Added",
        `Added ${studentRow.name} to project group "${existing.group_name}".`,
        "group",
      );

      return mapProjectGroup(updated);
    });
  }

  public async removeProjectGroupMember(
    groupId: string,
    studentId: string,
    actor: User,
  ): Promise<ProjectGroup> {
    const institutionId = requireInstitutionId(actor);

    return sql.begin(async (tx) => {
      const q = tx as unknown as QueryClient;
      const existingRows = (await q<ProjectGroupRow[]>`
        SELECT
          id, institution_id, section_id, group_name, project_title, project_description,
          guide, project_marks, max_project_marks, status, approved_by, members,
          created_at, updated_at, deleted_at
        FROM public.project_groups
        WHERE id = ${groupId}
          AND institution_id = ${institutionId}
          AND deleted_at IS NULL
        LIMIT 1
      `) as ProjectGroupRow[];

      const existing = existingRows[0];
      if (!existing) {
        throw new AuthorizationError("Project group not found", "NOT_FOUND");
      }

      await this.assertSectionAccess(existing.section_id, actor, q);

      const members = parseJsonArray<ProjectGroupMember>(existing.members);
      if (!members.some((m) => m.studentId === studentId)) {
        throw new AuthorizationError("Student is not a member of this project group", "NOT_FOUND");
      }

      const nextMembers = members.filter((m) => m.studentId !== studentId);
      if (nextMembers.length > 0 && !nextMembers.some((m) => m.role === "Leader")) {
        nextMembers[0] = { ...nextMembers[0]!, role: "Leader" };
      }

      await q`
        UPDATE public.students
        SET project_group_id = NULL, updated_at = NOW()
        WHERE id = ${studentId}
          AND project_group_id = ${existing.id}
          AND section_id = ${existing.section_id}
          AND institution_id = ${institutionId}
          AND deleted_at IS NULL
      `;

      const updatedRows = (await q<ProjectGroupRow[]>`
        UPDATE public.project_groups
        SET members = ${JSON.stringify(nextMembers)}::jsonb, updated_at = NOW()
        WHERE id = ${existing.id}
          AND institution_id = ${institutionId}
          AND deleted_at IS NULL
        RETURNING
          id, institution_id, section_id, group_name, project_title, project_description,
          guide, project_marks, max_project_marks, status, approved_by, members,
          created_at, updated_at, deleted_at
      `) as ProjectGroupRow[];

      const updated = updatedRows[0];
      if (!updated) throw new Error("Failed to remove member from project group");

      await this.logActivity(
        q,
        institutionId,
        actor.id,
        "Group Member Removed",
        `Removed member from project group "${existing.group_name}".`,
        "group",
      );

      return mapProjectGroup(updated);
    });
  }

  public async deleteProjectGroup(groupId: string, actor: User): Promise<boolean> {
    const institutionId = requireInstitutionId(actor);

    return sql.begin(async (tx) => {
      const q = tx as unknown as QueryClient;
      const existingRows = (await q<ProjectGroupRow[]>`
        SELECT
          id, institution_id, section_id, group_name, project_title, project_description,
          guide, project_marks, max_project_marks, status, approved_by, members,
          created_at, updated_at, deleted_at
        FROM public.project_groups
        WHERE id = ${groupId}
          AND institution_id = ${institutionId}
          AND deleted_at IS NULL
        LIMIT 1
      `) as ProjectGroupRow[];

      const existing = existingRows[0];
      if (!existing) {
        throw new AuthorizationError("Project group not found", "NOT_FOUND");
      }

      await this.assertSectionAccess(existing.section_id, actor, q);

      await q`
        UPDATE public.project_groups
        SET deleted_at = NOW(), updated_at = NOW()
        WHERE id = ${existing.id}
          AND institution_id = ${institutionId}
          AND deleted_at IS NULL
      `;

      await q`
        UPDATE public.students
        SET project_group_id = NULL, updated_at = NOW()
        WHERE project_group_id = ${existing.id}
          AND section_id = ${existing.section_id}
          AND institution_id = ${institutionId}
          AND deleted_at IS NULL
      `;

      await this.logActivity(
        q,
        institutionId,
        actor.id,
        "Group Deleted",
        `Deleted project group "${existing.group_name}".`,
        "group",
      );

      return true;
    });
  }

  public async updateProjectGroupStatus(
    groupId: string,
    status: "In Progress" | "Completed" | "Pending Review",
    actor: User,
  ): Promise<ProjectGroup> {
    const institutionId = requireInstitutionId(actor);

    return sql.begin(async (tx) => {
      const q = tx as unknown as QueryClient;
      const existingRows = (await q<ProjectGroupRow[]>`
        SELECT
          id, institution_id, section_id, group_name, project_title, project_description,
          guide, project_marks, max_project_marks, status, approved_by, members,
          created_at, updated_at, deleted_at
        FROM public.project_groups
        WHERE id = ${groupId}
          AND institution_id = ${institutionId}
          AND deleted_at IS NULL
        LIMIT 1
      `) as ProjectGroupRow[];

      const existing = existingRows[0];
      if (!existing) {
        throw new AuthorizationError("Project group not found", "NOT_FOUND");
      }

      await this.assertSectionAccess(existing.section_id, actor, q);

      const updatedRows = (await q<ProjectGroupRow[]>`
        UPDATE public.project_groups
        SET status = ${status}, updated_at = NOW()
        WHERE id = ${existing.id} AND institution_id = ${institutionId}
        RETURNING
          id, institution_id, section_id, group_name, project_title, project_description,
          guide, project_marks, max_project_marks, status, approved_by, members,
          created_at, updated_at, deleted_at
      `) as ProjectGroupRow[];

      const updated = updatedRows[0];
      if (!updated) throw new Error("Failed to update project group");
      return mapProjectGroup(updated);
    });
  }

  public async getGroupRequests(
    actor: User,
    sectionId?: string,
    preloadedStudent?: Student | null,
  ): Promise<GroupRequest[]> {
    const institutionId = requireInstitutionId(actor);

    if (actor.role === "student") {
      const student = await this.resolveActiveStudent(actor, preloadedStudent);
      if (!student) {
        throw new AuthorizationError("Active student enrollment not found", "FORBIDDEN");
      }
      const rows = (await sql<GroupRequestRow[]>`
        SELECT
          id, institution_id, student_id, student_name, section_id,
          proposed_group_name, proposed_project_title, proposed_members,
          status, reviewed_by, feedback, created_at, updated_at, deleted_at
        FROM public.group_requests
        WHERE institution_id = ${institutionId}
          AND student_id = ${student.id}
          AND deleted_at IS NULL
        ORDER BY created_at DESC
      `) as GroupRequestRow[];
      return rows.map(mapGroupRequest);
    }

    if (sectionId) {
      await this.assertSectionAccess(sectionId, actor);
      const rows = (await sql<GroupRequestRow[]>`
        SELECT
          id, institution_id, student_id, student_name, section_id,
          proposed_group_name, proposed_project_title, proposed_members,
          status, reviewed_by, feedback, created_at, updated_at, deleted_at
        FROM public.group_requests
        WHERE institution_id = ${institutionId}
          AND section_id = ${sectionId}
          AND deleted_at IS NULL
        ORDER BY created_at DESC
      `) as GroupRequestRow[];
      return rows.map(mapGroupRequest);
    }

    if (actor.role === "admin") {
      const rows = (await sql<GroupRequestRow[]>`
        SELECT
          gr.id, gr.institution_id, gr.student_id, gr.student_name, gr.section_id,
          gr.proposed_group_name, gr.proposed_project_title, gr.proposed_members,
          gr.status, gr.reviewed_by, gr.feedback, gr.created_at, gr.updated_at, gr.deleted_at
        FROM public.group_requests gr
        JOIN public.sections s ON s.id = gr.section_id
        WHERE gr.institution_id = ${institutionId}
          AND gr.deleted_at IS NULL
          AND s.deleted_at IS NULL
        ORDER BY gr.created_at DESC
      `) as GroupRequestRow[];
      return rows.map(mapGroupRequest);
    }

    const rows = (await sql<GroupRequestRow[]>`
      SELECT
        gr.id, gr.institution_id, gr.student_id, gr.student_name, gr.section_id,
        gr.proposed_group_name, gr.proposed_project_title, gr.proposed_members,
        gr.status, gr.reviewed_by, gr.feedback, gr.created_at, gr.updated_at, gr.deleted_at
      FROM public.group_requests gr
      JOIN public.sections s ON s.id = gr.section_id
      WHERE gr.institution_id = ${institutionId}
        AND s.teacher_id = ${actor.id}
        AND gr.deleted_at IS NULL
        AND s.deleted_at IS NULL
      ORDER BY gr.created_at DESC
    `) as GroupRequestRow[];
    return rows.map(mapGroupRequest);
  }

  public async submitGroupRequest(
    data: {
      proposedGroupName: string;
      proposedProjectTitle: string;
      partnerStudentIds?: string[] | undefined;
    },
    actor: User,
  ): Promise<GroupRequest> {
    const institutionId = requireInstitutionId(actor);
    const student = await this.getActiveStudentForUser(actor);
    if (!student) {
      throw new AuthorizationError("Active student enrollment not found", "FORBIDDEN");
    }

    return sql.begin(async (tx) => {
      const q = tx as unknown as QueryClient;
      const memberIds = Array.from(new Set([student.id, ...(data.partnerStudentIds ?? [])]));
      await this.validateSameSectionMembers(q, student.sectionId, institutionId, memberIds);

      const reqId = `req_${crypto.randomUUID()}`;
      const rows = (await q<GroupRequestRow[]>`
        INSERT INTO public.group_requests (
          id, institution_id, student_id, student_name, section_id,
          proposed_group_name, proposed_project_title, proposed_members,
          status, created_at, updated_at
        )
        VALUES (
          ${reqId},
          ${institutionId},
          ${student.id},
          ${student.name},
          ${student.sectionId},
          ${data.proposedGroupName.trim()},
          ${data.proposedProjectTitle.trim()},
          ${JSON.stringify(memberIds)}::jsonb,
          'Pending',
          NOW(),
          NOW()
        )
        RETURNING
          id, institution_id, student_id, student_name, section_id,
          proposed_group_name, proposed_project_title, proposed_members,
          status, reviewed_by, feedback, created_at, updated_at, deleted_at
      `) as GroupRequestRow[];

      const created = rows[0];
      if (!created) throw new Error("Failed to submit group request");

      await this.logActivity(
        q,
        institutionId,
        actor.id,
        "Group Proposed",
        `${student.name} proposed team "${created.proposed_group_name}".`,
        "group",
      );

      return mapGroupRequest(created);
    });
  }

  public async reviewGroupRequest(
    requestId: string,
    status: "Approved" | "Rejected",
    feedback: string | undefined,
    actor: User,
  ): Promise<GroupRequest> {
    const institutionId = requireInstitutionId(actor);

    return sql.begin(async (tx) => {
      const q = tx as unknown as QueryClient;
      const rows = (await q<GroupRequestRow[]>`
        SELECT
          id, institution_id, student_id, student_name, section_id,
          proposed_group_name, proposed_project_title, proposed_members,
          status, reviewed_by, feedback, created_at, updated_at, deleted_at
        FROM public.group_requests
        WHERE id = ${requestId}
          AND institution_id = ${institutionId}
          AND deleted_at IS NULL
        LIMIT 1
        FOR UPDATE
      `) as GroupRequestRow[];

      const existing = rows[0];
      if (!existing) {
        throw new AuthorizationError("Proposal request not found", "NOT_FOUND");
      }

      await this.assertSectionAccess(existing.section_id, actor, q);

      if (existing.status !== "Pending") {
        throw new DomainError("Group proposal has already been reviewed", 409);
      }

      const updatedRows = (await q<GroupRequestRow[]>`
        UPDATE public.group_requests
        SET
          status = ${status},
          reviewed_by = ${actor.name},
          feedback = ${feedback ?? null},
          updated_at = NOW()
        WHERE id = ${existing.id} AND institution_id = ${institutionId}
        RETURNING
          id, institution_id, student_id, student_name, section_id,
          proposed_group_name, proposed_project_title, proposed_members,
          status, reviewed_by, feedback, created_at, updated_at, deleted_at
      `) as GroupRequestRow[];

      if (status === "Approved") {
        const proposedIds = Array.from(
          new Set([existing.student_id, ...parseJsonArray<string>(existing.proposed_members)]),
        );
        const memberStudents = await this.validateSameSectionMembers(
          q,
          existing.section_id,
          institutionId,
          proposedIds,
        );
        const conflict = memberStudents.find((st) => Boolean(st.project_group_id));
        if (conflict) {
          throw new DomainError(
            `Student "${conflict.name}" is already assigned to another project group`,
            409,
          );
        }
        const members: ProjectGroupMember[] = memberStudents.map((st) => ({
          studentId: st.id,
          studentName: st.name,
          rollNumber: st.roll_number,
          role: st.id === existing.student_id ? "Leader" : "Member",
        }));

        const groupId = `grp_${crypto.randomUUID()}`;
        await q`
          INSERT INTO public.project_groups (
            id, institution_id, section_id, group_name, project_title, project_description,
            guide, project_marks, max_project_marks, status, approved_by, members, created_at, updated_at
          )
          VALUES (
            ${groupId},
            ${institutionId},
            ${existing.section_id},
            ${existing.proposed_group_name},
            ${existing.proposed_project_title},
            ${`Student-proposed project approved by ${actor.name}`},
            ${actor.name},
            0,
            20,
            'In Progress',
            ${actor.name},
            ${JSON.stringify(members)}::jsonb,
            NOW(),
            NOW()
          )
        `;

        const memberIds = memberStudents.map((m) => m.id);
        await q`
          UPDATE public.students
          SET project_group_id = ${groupId}, updated_at = NOW()
          WHERE id = ANY(${memberIds})
            AND section_id = ${existing.section_id}
            AND institution_id = ${institutionId}
        `;
      }

      await this.logActivity(
        q,
        institutionId,
        actor.id,
        `Proposal ${status}`,
        `${status} team proposal "${existing.proposed_group_name}" by ${existing.student_name}.`,
        "group",
      );

      const updated = updatedRows[0];
      if (!updated) throw new Error("Failed to review proposal");
      return mapGroupRequest(updated);
    });
  }

  // --- Announcements ---
  public async getAnnouncements(
    actor: User,
    sectionId?: string,
    preloadedStudent?: Student | null,
  ): Promise<Announcement[]> {
    const institutionId = requireInstitutionId(actor);

    if (actor.role === "student") {
      const student = await this.resolveActiveStudent(actor, preloadedStudent);
      if (!student) {
        throw new AuthorizationError("Active student enrollment not found", "FORBIDDEN");
      }
      if (sectionId && sectionId !== student.sectionId) {
        throw new AuthorizationError("Access denied to another section", "FORBIDDEN");
      }
      const rows = (await sql<AnnouncementRow[]>`
        SELECT
          id, institution_id, section_id, title, message, teacher_name,
          priority, created_at, updated_at, deleted_at
        FROM public.announcements
        WHERE institution_id = ${institutionId}
          AND section_id = ${student.sectionId}
          AND deleted_at IS NULL
        ORDER BY created_at DESC
      `) as AnnouncementRow[];
      return rows.map(mapAnnouncement);
    }

    if (sectionId) {
      await this.assertSectionAccess(sectionId, actor);
      const rows = (await sql<AnnouncementRow[]>`
        SELECT
          id, institution_id, section_id, title, message, teacher_name,
          priority, created_at, updated_at, deleted_at
        FROM public.announcements
        WHERE institution_id = ${institutionId}
          AND section_id = ${sectionId}
          AND deleted_at IS NULL
        ORDER BY created_at DESC
      `) as AnnouncementRow[];
      return rows.map(mapAnnouncement);
    }

    if (actor.role === "admin") {
      const rows = (await sql<AnnouncementRow[]>`
        SELECT
          an.id, an.institution_id, an.section_id, an.title, an.message, an.teacher_name,
          an.priority, an.created_at, an.updated_at, an.deleted_at
        FROM public.announcements an
        JOIN public.sections s ON s.id = an.section_id
        WHERE an.institution_id = ${institutionId}
          AND an.deleted_at IS NULL
          AND s.deleted_at IS NULL
        ORDER BY an.created_at DESC
      `) as AnnouncementRow[];
      return rows.map(mapAnnouncement);
    }

    const rows = (await sql<AnnouncementRow[]>`
      SELECT
        an.id, an.institution_id, an.section_id, an.title, an.message, an.teacher_name,
        an.priority, an.created_at, an.updated_at, an.deleted_at
      FROM public.announcements an
      JOIN public.sections s ON s.id = an.section_id
      WHERE an.institution_id = ${institutionId}
        AND s.teacher_id = ${actor.id}
        AND an.deleted_at IS NULL
        AND s.deleted_at IS NULL
      ORDER BY an.created_at DESC
    `) as AnnouncementRow[];
    return rows.map(mapAnnouncement);
  }

  public async createAnnouncement(
    data: {
      title: string;
      message: string;
      sectionId: string;
      priority: "normal" | "important";
    },
    actor: User,
  ): Promise<Announcement> {
    const institutionId = requireInstitutionId(actor);

    return sql.begin(async (tx) => {
      const q = tx as unknown as QueryClient;
      await this.assertSectionAccess(data.sectionId, actor, q);

      const id = `ann_${crypto.randomUUID()}`;
      const rows = (await q<AnnouncementRow[]>`
        INSERT INTO public.announcements (
          id, institution_id, section_id, title, message, teacher_name, priority, created_at, updated_at
        )
        VALUES (
          ${id},
          ${institutionId},
          ${data.sectionId},
          ${data.title.trim()},
          ${data.message.trim()},
          ${actor.name},
          ${data.priority},
          NOW(),
          NOW()
        )
        RETURNING
          id, institution_id, section_id, title, message, teacher_name,
          priority, created_at, updated_at, deleted_at
      `) as AnnouncementRow[];

      const created = rows[0];
      if (!created) throw new Error("Failed to create announcement");

      await this.logActivity(
        q,
        institutionId,
        actor.id,
        "Announcement Posted",
        `Posted "${created.title}".`,
        "announcement",
      );

      return mapAnnouncement(created);
    });
  }

  public async deleteAnnouncement(announcementId: string, actor: User): Promise<boolean> {
    const institutionId = requireInstitutionId(actor);

    return sql.begin(async (tx) => {
      const q = tx as unknown as QueryClient;
      const rows = (await q<AnnouncementRow[]>`
        SELECT
          id, institution_id, section_id, title, message, teacher_name,
          priority, created_at, updated_at, deleted_at
        FROM public.announcements
        WHERE id = ${announcementId}
          AND institution_id = ${institutionId}
          AND deleted_at IS NULL
        LIMIT 1
      `) as AnnouncementRow[];

      const existing = rows[0];
      if (!existing) {
        throw new AuthorizationError("Announcement not found", "NOT_FOUND");
      }

      await this.assertSectionAccess(existing.section_id, actor, q);

      await q`
        UPDATE public.announcements
        SET deleted_at = NOW(), updated_at = NOW()
        WHERE id = ${existing.id} AND institution_id = ${institutionId}
      `;

      return true;
    });
  }

  // --- Dashboard Metrics ---
  public async getTeacherDashboardStats(actor: User): Promise<{
    totalSections: number;
    totalStudents: number;
    activeAssignments: number;
    projectGroups: number;
    pendingApprovals: number;
    sectionStudentCounts: Record<string, number>;
  }> {
    const institutionId = requireInstitutionId(actor);
    const teacherFilter = actor.role === "admin" ? sql`` : sql`AND s.teacher_id = ${actor.id}`;

    const [row] = await sql<
      Array<{
        total_sections: number;
        total_students: number;
        active_assignments: number;
        project_groups: number;
        pending_approvals: number;
        section_student_counts: Record<string, number> | string | null;
      }>
    >`
      WITH visible_sections AS (
        SELECT s.id
        FROM public.sections s
        WHERE s.institution_id = ${institutionId}
          AND s.deleted_at IS NULL
          ${teacherFilter}
      ),
      per_section_counts AS (
        SELECT st.section_id, COUNT(*)::int AS cnt
        FROM public.students st
        JOIN visible_sections vs ON vs.id = st.section_id
        WHERE st.institution_id = ${institutionId}
          AND st.deleted_at IS NULL
        GROUP BY st.section_id
      )
      SELECT
        (SELECT COUNT(*)::int FROM visible_sections) AS total_sections,
        COALESCE((SELECT SUM(cnt)::int FROM per_section_counts), 0) AS total_students,
        (
          SELECT COUNT(*)::int
          FROM public.assignments a
          JOIN visible_sections vs ON vs.id = a.section_id
          WHERE a.institution_id = ${institutionId}
            AND a.deleted_at IS NULL
            AND a.status = 'Active'
        ) AS active_assignments,
        (
          SELECT COUNT(*)::int
          FROM public.project_groups g
          JOIN visible_sections vs ON vs.id = g.section_id
          WHERE g.institution_id = ${institutionId}
            AND g.deleted_at IS NULL
        ) AS project_groups,
        (
          SELECT COUNT(*)::int
          FROM public.group_requests gr
          JOIN visible_sections vs ON vs.id = gr.section_id
          WHERE gr.institution_id = ${institutionId}
            AND gr.deleted_at IS NULL
            AND gr.status = 'Pending'
        ) AS pending_approvals,
        COALESCE(
          (SELECT jsonb_object_agg(section_id, cnt) FROM per_section_counts),
          '{}'::jsonb
        ) AS section_student_counts
    `;

    let sectionStudentCounts: Record<string, number> = {};
    if (row?.section_student_counts) {
      sectionStudentCounts =
        typeof row.section_student_counts === "string"
          ? (JSON.parse(row.section_student_counts) as Record<string, number>)
          : row.section_student_counts;
    }

    return {
      totalSections: row?.total_sections ?? 0,
      totalStudents: row?.total_students ?? 0,
      activeAssignments: row?.active_assignments ?? 0,
      projectGroups: row?.project_groups ?? 0,
      pendingApprovals: row?.pending_approvals ?? 0,
      sectionStudentCounts,
    };
  }
}

export const db = new PostgresAcademicStore();

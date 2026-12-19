import crypto from "node:crypto";
import { sql } from "../config/database";
import { NotificationService } from "../modules/submissions/notification.service";
import { logger } from "../config/logger";
import { SCHEDULER_LOCK_KEYS, withAdvisoryLock } from "./schedulerLock";
import type { MarksReconciliationAlert } from "@handover/shared";

interface RawAlertRow {
  id: string;
  institution_id?: string | null;
  section_id: string;
  assignment_id: string;
  student_id: string;
  submission_id: string;
  student_name?: string | null;
  roll_number?: string | null;
  assignment_title?: string | null;
  status: "ACTIVE" | "RESOLVED" | "DISMISSED";
  days_pending?: number | string | null;
  reminder_count?: number | string | null;
  last_reminded_at?: string | Date | null;
  resolved_at?: string | Date | null;
  resolved_by?: string | null;
  created_at: string | Date;
  updated_at: string | Date;
}

function toIsoString(val: string | Date | null | undefined): string | undefined {
  if (!val) return undefined;
  return val instanceof Date ? val.toISOString() : String(val);
}

function mapAlertRow(row: RawAlertRow): MarksReconciliationAlert {
  return {
    id: row.id,
    institutionId: row.institution_id ?? undefined,
    sectionId: row.section_id,
    assignmentId: row.assignment_id,
    studentId: row.student_id,
    studentName: row.student_name ?? undefined,
    rollNumber: row.roll_number ?? undefined,
    assignmentTitle: row.assignment_title ?? undefined,
    submissionId: row.submission_id,
    status: row.status,
    daysPending: Number(row.days_pending ?? 0),
    reminderCount: Number(row.reminder_count ?? 0),
    lastRemindedAt: toIsoString(row.last_reminded_at),
    resolvedAt: toIsoString(row.resolved_at),
    resolvedBy: row.resolved_by ?? undefined,
    createdAt: toIsoString(row.created_at) ?? new Date().toISOString(),
    updatedAt: toIsoString(row.updated_at) ?? new Date().toISOString(),
  };
}

export interface ReconciliationSummary {
  sectionId: string;
  totalVerified: number;
  totalWithMarks: number;
  totalMissingMarks: number;
  alerts: MarksReconciliationAlert[];
}

export class MarksReconciliationService {
  private static scheduledInterval: NodeJS.Timeout | null = null;

  /**
   * Scans a section (or institution-verified submissions) for verified submissions missing marks.
   */
  public static async runReconciliation(
    sectionId: string,
    assignmentId?: string,
    gracePeriodDays: number = 2,
    institutionId?: string,
  ): Promise<ReconciliationSummary> {
    const alerts: MarksReconciliationAlert[] = [];

    const subCondition = assignmentId ? sql`AND s.assignment_id = ${assignmentId}` : sql``;
    const instCondition = institutionId
      ? sql`AND s.institution_id = ${institutionId} AND sec.institution_id = ${institutionId}`
      : sql``;
    const alertInstCondition = institutionId ? sql`AND a.institution_id = ${institutionId}` : sql``;

    const verifiedSubs = await sql`
      SELECT
        s.id AS submission_id,
        s.institution_id,
        s.section_id,
        s.assignment_id,
        s.student_id,
        s.student_name,
        s.graded_marks,
        s.created_at,
        sec.teacher_id AS section_teacher_id,
        st.user_id AS student_user_id,
        m.id AS marks_record_id,
        m.internal_marks,
        m.lab_record_marks,
        m.practical_marks,
        m.project_marks,
        m.assignment_marks
      FROM public.assignment_submissions s
      JOIN public.sections sec ON sec.id = s.section_id
      LEFT JOIN public.students st ON st.id = s.student_id
      LEFT JOIN public.marks m ON m.student_id = s.student_id AND m.section_id = s.section_id AND m.deleted_at IS NULL
      WHERE s.section_id = ${sectionId}
        AND s.status = 'Verified'
        AND s.deleted_at IS NULL
        AND sec.deleted_at IS NULL
        ${subCondition}
        ${instCondition}
    `;

    let totalVerified = 0;
    let totalWithMarks = 0;
    let totalMissingMarks = 0;
    let newlyCreatedCount = 0;

    const gradedSubIds: string[] = [];
    const gradedStudentIds: string[] = [];
    const gradedAssignmentIds: string[] = [];
    const missingCandidates: Array<{
      row: (typeof verifiedSubs)[number];
      daysSince: number;
    }> = [];

    for (const row of verifiedSubs) {
      totalVerified++;
      // Primary check: explicit per-submission grade (s.graded_marks IS NOT NULL, including 0).
      // Fallback: legacy gradebook marks (assignment_marks or continuous total > 0) when
      // per-submission grading has not yet been recorded on the submission row.
      const hasSubmissionGrade = row.graded_marks !== null && row.graded_marks !== undefined;
      const totalEntered =
        Number(row.internal_marks ?? 0) +
        Number(row.lab_record_marks ?? 0) +
        Number(row.practical_marks ?? 0) +
        Number(row.project_marks ?? 0) +
        Number(row.assignment_marks ?? 0);

      const hasMarks = hasSubmissionGrade || (Boolean(row.marks_record_id) && totalEntered > 0);

      if (hasMarks) {
        totalWithMarks++;
        gradedSubIds.push(String(row.submission_id));
        gradedStudentIds.push(String(row.student_id));
        gradedAssignmentIds.push(String(row.assignment_id));
      } else {
        const submissionDate = new Date(row.created_at);
        const daysSince = Math.floor(
          (Date.now() - submissionDate.getTime()) / (1000 * 60 * 60 * 24),
        );

        if (daysSince <= gracePeriodDays) {
          continue;
        }

        totalMissingMarks++;
        missingCandidates.push({ row, daysSince });
      }
    }

    // Batch-resolve all active alerts for submissions that now have marks (1 query instead of N)
    if (gradedSubIds.length > 0) {
      await sql`
        UPDATE public.marks_reconciliation_alerts a
        SET status = 'RESOLVED', resolved_at = NOW(), updated_at = NOW()
        WHERE a.status = 'ACTIVE'
          AND a.section_id = ${sectionId}
          ${alertInstCondition}
          AND (
            a.submission_id = ANY(${gradedSubIds}::text[])
            OR EXISTS (
              SELECT 1
              FROM unnest(${gradedStudentIds}::text[], ${gradedAssignmentIds}::text[]) AS g(student_id, assignment_id)
              WHERE a.student_id = g.student_id AND a.assignment_id = g.assignment_id
            )
          )
      `;
    }

    // Batch-load existing alerts for all missing-marks candidates (1 query instead of N)
    if (missingCandidates.length > 0) {
      const candidateSubIds = missingCandidates.map((c) => String(c.row.submission_id));
      const candidateStudentIds = missingCandidates.map((c) => String(c.row.student_id));
      const candidateAssignmentIds = missingCandidates.map((c) => String(c.row.assignment_id));

      const existingRows = await sql<RawAlertRow[]>`
        SELECT
          a.id,
          a.institution_id,
          a.section_id,
          a.assignment_id,
          a.student_id,
          a.submission_id,
          a.status,
          a.days_pending,
          a.reminder_count,
          a.last_reminded_at,
          a.resolved_at,
          a.resolved_by,
          a.created_at,
          a.updated_at,
          st.name AS student_name,
          st.roll_number,
          asn.title AS assignment_title
        FROM public.marks_reconciliation_alerts a
        LEFT JOIN public.students st ON st.id = a.student_id
        LEFT JOIN public.assignments asn ON asn.id = a.assignment_id
        WHERE a.section_id = ${sectionId}
          ${alertInstCondition}
          AND (
            a.submission_id = ANY(${candidateSubIds}::text[])
            OR (
              a.status = 'ACTIVE'
              AND EXISTS (
                SELECT 1
                FROM unnest(${candidateStudentIds}::text[], ${candidateAssignmentIds}::text[]) AS c(student_id, assignment_id)
                WHERE a.student_id = c.student_id AND a.assignment_id = c.assignment_id
              )
            )
          )
      `;

      const existingBySubId = new Map<string, RawAlertRow>();
      const existingActiveByPair = new Map<string, RawAlertRow>();
      for (const ex of existingRows) {
        existingBySubId.set(ex.submission_id, ex);
        if (ex.status === "ACTIVE") {
          existingActiveByPair.set(`${ex.student_id}::${ex.assignment_id}`, ex);
        }
      }

      const toUpdateIds: string[] = [];
      const toUpdateDays: number[] = [];
      const toUpdateSubIds: string[] = [];

      const toInsert: MarksReconciliationAlert[] = [];
      const studentNotifications: Array<{
        institutionId: string;
        userId: string;
        assignmentId: string;
        submissionId: string;
      }> = [];

      const nowIso = new Date().toISOString();

      for (const { row, daysSince } of missingCandidates) {
        const subId = String(row.submission_id);
        const pairKey = `${row.student_id}::${row.assignment_id}`;
        const current = existingBySubId.get(subId) ?? existingActiveByPair.get(pairKey);

        if (current) {
          if (current.status === "ACTIVE") {
            toUpdateIds.push(current.id);
            toUpdateDays.push(daysSince);
            toUpdateSubIds.push(subId);
            alerts.push(
              mapAlertRow({
                ...current,
                days_pending: daysSince,
                submission_id: subId,
                student_name: current.student_name ?? row.student_name,
                updated_at: nowIso,
              }),
            );
          }
        } else {
          const alertId = `rec_${crypto.randomUUID()}`;
          const newAlert: MarksReconciliationAlert = {
            id: alertId,
            institutionId: row.institution_id,
            sectionId: row.section_id,
            assignmentId: row.assignment_id,
            submissionId: subId,
            studentId: row.student_id,
            studentName: row.student_name,
            status: "ACTIVE",
            daysPending: daysSince,
            reminderCount: 0,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          toInsert.push(newAlert);
          newlyCreatedCount++;
          alerts.push(newAlert);

          if (row.student_user_id) {
            studentNotifications.push({
              institutionId: row.institution_id,
              userId: row.student_user_id,
              assignmentId: row.assignment_id,
              submissionId: subId,
            });
          }
        }
      }

      if (toUpdateIds.length > 0) {
        await sql`
          UPDATE public.marks_reconciliation_alerts a
          SET days_pending = u.days_pending,
              submission_id = u.submission_id,
              updated_at = NOW()
          FROM unnest(
            ${toUpdateIds}::text[],
            ${toUpdateDays}::int[],
            ${toUpdateSubIds}::text[]
          ) AS u(id, days_pending, submission_id)
          WHERE a.id = u.id
            AND a.section_id = ${sectionId}
            ${alertInstCondition}
        `;
      }

      if (toInsert.length > 0) {
        await sql`
          INSERT INTO public.marks_reconciliation_alerts (
            id, institution_id, section_id, assignment_id, student_id, submission_id,
            status, days_pending, reminder_count, created_at, updated_at
          )
          SELECT
            u.id,
            u.institution_id,
            u.section_id,
            u.assignment_id,
            u.student_id,
            u.submission_id,
            'ACTIVE',
            u.days_pending,
            0,
            NOW(),
            NOW()
          FROM unnest(
            ${toInsert.map((a) => a.id)}::text[],
            ${toInsert.map((a) => a.institutionId ?? "")}::text[],
            ${toInsert.map((a) => a.sectionId)}::text[],
            ${toInsert.map((a) => a.assignmentId)}::text[],
            ${toInsert.map((a) => a.studentId)}::text[],
            ${toInsert.map((a) => a.submissionId)}::text[],
            ${toInsert.map((a) => a.daysPending)}::int[]
          ) AS u(id, institution_id, section_id, assignment_id, student_id, submission_id, days_pending)
        `;
      }

      if (studentNotifications.length > 0) {
        await Promise.all(
          studentNotifications.map((n) =>
            NotificationService.createNotification({
              institutionId: n.institutionId,
              userId: n.userId,
              role: "student",
              title: "Assignment Evaluation Pending",
              message:
                "Your assignment has been verified and is awaiting final evaluation by your instructor.",
              type: "marks_pending",
              relatedAssignmentId: n.assignmentId,
              relatedSubmissionId: n.submissionId,
            }).catch(() => {}),
          ),
        );
      }
    }

    const firstRow = verifiedSubs[0];
    if (newlyCreatedCount > 0 && firstRow?.section_teacher_id) {
      await NotificationService.createNotification({
        institutionId: firstRow.institution_id,
        userId: firstRow.section_teacher_id,
        role: "teacher",
        title: "Marks Reconciliation Alert",
        message: `${newlyCreatedCount} newly detected student submission(s) in section are verified but missing gradebook marks.`,
        type: "marks_reconciliation",
      }).catch(() => {});
    }

    return {
      sectionId,
      totalVerified,
      totalWithMarks,
      totalMissingMarks,
      alerts,
    };
  }

  /**
   * Fetches all active reconciliation alerts scoped to institution and optionally section/teacher.
   */
  public static async getOpenAlerts(params: {
    institutionId: string;
    teacherId?: string;
    sectionId?: string;
  }): Promise<MarksReconciliationAlert[]> {
    const sectionFilter = params.sectionId ? sql`AND a.section_id = ${params.sectionId}` : sql``;
    const teacherFilter = params.teacherId ? sql`AND sec.teacher_id = ${params.teacherId}` : sql``;

    const rows = await sql<RawAlertRow[]>`
      SELECT
        a.id,
        a.institution_id,
        a.section_id,
        a.assignment_id,
        a.student_id,
        a.submission_id,
        a.status,
        a.days_pending,
        a.reminder_count,
        a.last_reminded_at,
        a.resolved_at,
        a.resolved_by,
        a.created_at,
        a.updated_at,
        st.name AS student_name,
        st.roll_number,
        asn.title AS assignment_title
      FROM public.marks_reconciliation_alerts a
      JOIN public.sections sec ON sec.id = a.section_id
      LEFT JOIN public.students st ON st.id = a.student_id
      LEFT JOIN public.assignments asn ON asn.id = a.assignment_id
      WHERE a.status = 'ACTIVE'
        AND a.institution_id = ${params.institutionId}
        AND sec.deleted_at IS NULL
        ${sectionFilter}
        ${teacherFilter}
      ORDER BY a.days_pending DESC, a.created_at DESC
    `;

    return rows.map(mapAlertRow);
  }

  /**
   * Resolves a reconciliation alert strictly within actor's institution (and owned section for teachers).
   */
  public static async resolveAlert(
    alertId: string,
    params: { institutionId: string; actorId: string; teacherId?: string },
  ): Promise<boolean> {
    const rows = await sql`
      SELECT a.id, sec.teacher_id
      FROM public.marks_reconciliation_alerts a
      JOIN public.sections sec ON sec.id = a.section_id
      WHERE a.id = ${alertId}
        AND a.institution_id = ${params.institutionId}
        AND sec.deleted_at IS NULL
      LIMIT 1
    `;

    const existing = rows[0];
    if (!existing) return false;
    if (params.teacherId && existing.teacher_id !== params.teacherId) {
      return false;
    }

    await sql`
      UPDATE public.marks_reconciliation_alerts
      SET status = 'RESOLVED', resolved_at = NOW(), resolved_by = ${params.actorId}, updated_at = NOW()
      WHERE id = ${alertId} AND institution_id = ${params.institutionId}
    `;
    return true;
  }

  public static startScheduledReconciliation(intervalMs: number = 3600000): void {
    if (this.scheduledInterval) return;
    this.scheduledInterval = setInterval(() => {
      void withAdvisoryLock(
        SCHEDULER_LOCK_KEYS.MARKS_RECONCILIATION,
        "marks.reconciliation",
        async () => {
          try {
            const sections = await sql<
              Array<{ id: string; institution_id: string }>
            >`SELECT id, institution_id FROM public.sections WHERE deleted_at IS NULL`;
            for (const sec of sections) {
              await this.runReconciliation(sec.id, undefined, 2, sec.institution_id);
            }
          } catch (err) {
            logger.error(
              "Scheduled reconciliation error",
              err instanceof Error ? err : new Error(String(err)),
            );
          }
        },
      );
    }, intervalMs);

    if (this.scheduledInterval.unref) {
      this.scheduledInterval.unref();
    }
  }

  public static stopScheduledReconciliation(): void {
    if (this.scheduledInterval) {
      clearInterval(this.scheduledInterval);
      this.scheduledInterval = null;
    }
  }
}

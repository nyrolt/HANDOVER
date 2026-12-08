import crypto from "node:crypto";
import { sql } from "../db/supabase";
import { NotificationService } from "./notificationService";
import type { MarksReconciliationAlert } from "../../backend/models/types";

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
    const instCondition = institutionId ? sql`AND s.institution_id = ${institutionId}` : sql``;

    const verifiedSubs = await sql`
      SELECT
        s.id AS submission_id,
        s.institution_id,
        s.section_id,
        s.assignment_id,
        s.student_id,
        s.student_name,
        s.created_at,
        sec.teacher_id AS section_teacher_id,
        st.user_id AS student_user_id,
        m.id AS marks_record_id,
        m.internal_marks,
        m.lab_record_marks,
        m.practical_marks,
        m.project_marks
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

    for (const row of verifiedSubs) {
      totalVerified++;
      const totalEntered =
        Number(row.internal_marks ?? 0) +
        Number(row.lab_record_marks ?? 0) +
        Number(row.practical_marks ?? 0) +
        Number(row.project_marks ?? 0);

      const hasMarks = Boolean(row.marks_record_id) && totalEntered > 0;

      if (hasMarks) {
        totalWithMarks++;
        await sql`
          UPDATE public.marks_reconciliation_alerts
          SET status = 'RESOLVED', resolved_at = NOW(), updated_at = NOW()
          WHERE submission_id = ${row.submission_id} AND status = 'ACTIVE'
        `;
      } else {
        const submissionDate = new Date(row.created_at);
        const daysSince = Math.floor(
          (Date.now() - submissionDate.getTime()) / (1000 * 60 * 60 * 24),
        );

        if (daysSince <= gracePeriodDays) {
          continue;
        }

        totalMissingMarks++;

        const existing = await sql<MarksReconciliationAlert[]>`
          SELECT id, institution_id, section_id, assignment_id, student_id, submission_id, status, resolved_at, created_at, updated_at
          FROM public.marks_reconciliation_alerts
          WHERE submission_id = ${row.submission_id}
        `;

        if (existing.length > 0 && existing[0]) {
          const rawStatus = String(
            (existing[0] as unknown as Record<string, unknown>)["status"] || "",
          );
          if (rawStatus === "ACTIVE") {
            alerts.push(existing[0]);
          }
        } else {
          const alertId = `rec_${crypto.randomUUID()}`;
          const newAlert: MarksReconciliationAlert = {
            id: alertId,
            institutionId: row.institution_id,
            sectionId: row.section_id,
            assignmentId: row.assignment_id,
            submissionId: row.submission_id,
            studentId: row.student_id,
            studentName: row.student_name,
            status: "ACTIVE",
            daysPending: daysSince,
            reminderCount: 0,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };

          await sql`
            INSERT INTO public.marks_reconciliation_alerts (
              id, institution_id, section_id, assignment_id, student_id, submission_id,
              status, days_pending, reminder_count, created_at, updated_at
            ) VALUES (
              ${newAlert.id}, ${newAlert.institutionId}, ${newAlert.sectionId}, ${newAlert.assignmentId},
              ${newAlert.studentId}, ${newAlert.submissionId},
              'ACTIVE', ${newAlert.daysPending}, 0, NOW(), NOW()
            )
          `;

          alerts.push(newAlert);

          if (row.student_user_id) {
            await NotificationService.createNotification({
              institutionId: row.institution_id,
              userId: row.student_user_id,
              role: "student",
              title: "Assignment Evaluation Pending",
              message:
                "Your assignment has been verified and is awaiting final evaluation by your instructor.",
              type: "marks_pending",
              relatedAssignmentId: row.assignment_id,
              relatedSubmissionId: row.submission_id,
            }).catch(() => {});
          }
        }
      }
    }

    const firstRow = verifiedSubs[0];
    if (totalMissingMarks > 0 && firstRow?.section_teacher_id) {
      await NotificationService.createNotification({
        institutionId: firstRow.institution_id,
        userId: firstRow.section_teacher_id,
        role: "teacher",
        title: "Marks Reconciliation Alert",
        message: `${totalMissingMarks} student submission(s) in section are verified but missing gradebook marks.`,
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

    const rows = (await sql<MarksReconciliationAlert[]>`
      SELECT a.*
      FROM public.marks_reconciliation_alerts a
      JOIN public.sections sec ON sec.id = a.section_id
      WHERE a.status = 'ACTIVE'
        AND a.institution_id = ${params.institutionId}
        AND sec.deleted_at IS NULL
        ${sectionFilter}
        ${teacherFilter}
      ORDER BY a.days_pending DESC, a.created_at DESC
    `) as MarksReconciliationAlert[];

    return rows;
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
    this.scheduledInterval = setInterval(async () => {
      try {
        const sections = await sql<
          Array<{ id: string; institution_id: string }>
        >`SELECT id, institution_id FROM public.sections WHERE deleted_at IS NULL`;
        for (const sec of sections) {
          await this.runReconciliation(sec.id, undefined, 2, sec.institution_id);
        }
      } catch (err) {
        console.error("Scheduled reconciliation error:", err);
      }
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

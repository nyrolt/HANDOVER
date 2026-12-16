import { db } from "../academic/db";
import {
  assertCan,
  NotificationIdSchema,
  PaginationQuerySchema,
  ReconciliationAlertIdSchema,
  RunReconciliationSchema,
  SectionIdSchema,
  TriggerBulkVerificationSchema,
  VerificationBatchIdSchema,
} from "@handover/shared";
import type { User } from "@handover/shared";
import { ControllerRequest, ControllerResponse } from "../auth/auth.controller";
import { VerificationQueueService } from "../../queues/verification.queue";
import { MarksReconciliationService } from "../../jobs/reconciliation.job";
import { NotificationService } from "./notification.service";
import { handleControllerError } from "../../middleware/error.middleware";
import { sql } from "../../config/database";

export class VerificationController {
  /**
   * Bulk triggers verification on submissions within the teacher's owned sections & institution
   */
  async triggerBulkVerification(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user || !user.institutionId) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      assertCan(user, "verify:submission", "verification", { institutionId: user.institutionId });

      const parsed = TriggerBulkVerificationSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: parsed.error.issues[0]?.message || "Invalid bulk verification payload.",
        });
      }
      const { assignmentId, sectionId, submissionIds } = parsed.data;

      if (sectionId) {
        await db.assertSectionAccess(sectionId, user);
      }

      interface SubQueueItem {
        id: string;
        institutionId: string;
        sectionId: string;
        assignmentId: string;
        studentId: string;
        studentName: string;
      }

      const teacherFilter = user.role === "admin" ? sql`` : sql`AND sec.teacher_id = ${user.id}`;
      let submissionsToQueue: SubQueueItem[] = [];

      if (submissionIds !== undefined) {
        submissionsToQueue = (await sql<SubQueueItem[]>`
          SELECT
            sub.id,
            sub.institution_id AS "institutionId",
            sub.section_id AS "sectionId",
            sub.assignment_id AS "assignmentId",
            sub.student_id AS "studentId",
            sub.student_name AS "studentName"
          FROM public.assignment_submissions sub
          JOIN public.sections sec ON sec.id = sub.section_id
          WHERE sub.id = ANY(${submissionIds})
            AND sub.institution_id = ${user.institutionId}
            AND sub.deleted_at IS NULL
            AND sec.deleted_at IS NULL
            ${teacherFilter}
        `) as SubQueueItem[];
      } else if (assignmentId || sectionId) {
        submissionsToQueue = (await sql<SubQueueItem[]>`
          SELECT
            sub.id,
            sub.institution_id AS "institutionId",
            sub.section_id AS "sectionId",
            sub.assignment_id AS "assignmentId",
            sub.student_id AS "studentId",
            sub.student_name AS "studentName"
          FROM public.assignment_submissions sub
          JOIN public.sections sec ON sec.id = sub.section_id
          WHERE sub.institution_id = ${user.institutionId}
            AND sub.deleted_at IS NULL
            AND sec.deleted_at IS NULL
            AND (${assignmentId || null}::text IS NULL OR sub.assignment_id = ${assignmentId || null})
            AND (${sectionId || null}::text IS NULL OR sub.section_id = ${sectionId || null})
            ${teacherFilter}
          ORDER BY sub.created_at ASC
          LIMIT 100
        `) as SubQueueItem[];
      }

      if (submissionsToQueue.length === 0) {
        return res.status(400).json({
          success: false,
          error: "No matching owned submissions found to queue for verification.",
        });
      }

      const { batchId, queuedCount } =
        await VerificationQueueService.enqueueBatch(submissionsToQueue);

      return res.status(202).json({
        success: true,
        data: {
          message: `Queued ${queuedCount} submissions for background batch verification.`,
          batchId,
          queuedCount,
        },
      });
    } catch (err: unknown) {
      return handleControllerError(err, res);
    }
  }

  /**
   * Returns live background queue progress scoped to a batch (only if owned in institution)
   */
  async getQueueProgress(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user || !user.institutionId) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      assertCan(user, "verify:submission", "verification", { institutionId: user.institutionId });

      const rawBatchId = (req.query as Record<string, unknown> | undefined)?.["batchId"];
      let batchId: string | undefined;
      if (rawBatchId !== undefined && rawBatchId !== "") {
        const parsedBatchId = VerificationBatchIdSchema.safeParse(rawBatchId);
        if (!parsedBatchId.success) {
          return res.status(400).json({
            success: false,
            error: parsedBatchId.error.issues[0]?.message || "Invalid batch ID format",
          });
        }
        batchId = parsedBatchId.data;
      }
      const progress = await VerificationQueueService.getBatchProgress(batchId, {
        institutionId: user.institutionId,
        teacherId: user.role === "admin" ? undefined : user.id,
      });
      return res.status(200).json({ success: true, data: progress });
    } catch (err: unknown) {
      return handleControllerError(err, res);
    }
  }

  /**
   * Run Marks Reconciliation Scan for an owned section
   */
  async runReconciliation(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user || !user.institutionId) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      assertCan(user, "reconcile:marks", "marks", { institutionId: user.institutionId });

      const parsed = RunReconciliationSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: parsed.error.issues[0]?.message || "Section ID is required",
        });
      }
      const { sectionId, assignmentId } = parsed.data;

      await db.assertSectionAccess(sectionId, user);

      const summary = await MarksReconciliationService.runReconciliation(
        sectionId,
        assignmentId,
        2,
        user.institutionId,
      );
      return res.status(200).json({ success: true, data: summary });
    } catch (err: unknown) {
      return handleControllerError(err, res);
    }
  }

  /**
   * Get open Marks Reconciliation Alerts scoped to institution & teacher's owned sections (paginated)
   */
  async getReconciliationAlerts(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user || !user.institutionId) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      assertCan(user, "reconcile:marks", "marks", { institutionId: user.institutionId });
      const rawQuery = (req.query || {}) as Record<string, unknown>;
      const parsedPage = PaginationQuerySchema.safeParse({
        limit: rawQuery["limit"] ?? 50,
        offset: rawQuery["offset"] ?? 0,
      });
      if (!parsedPage.success) {
        return res.status(400).json({
          success: false,
          error: parsedPage.error.issues[0]?.message || "Invalid pagination parameters",
        });
      }
      const rawSectionId = rawQuery["sectionId"];
      let sectionId: string | undefined;
      if (rawSectionId !== undefined && rawSectionId !== "") {
        const parsedSectionId = SectionIdSchema.safeParse(rawSectionId);
        if (!parsedSectionId.success) {
          return res.status(400).json({
            success: false,
            error: parsedSectionId.error.issues[0]?.message || "Invalid section ID format",
          });
        }
        sectionId = parsedSectionId.data;
      }

      if (sectionId) {
        await db.assertSectionAccess(sectionId, user);
      }

      const allAlerts = await MarksReconciliationService.getOpenAlerts({
        institutionId: user.institutionId,
        teacherId: user.role === "admin" ? undefined : user.id,
        sectionId,
      });
      const { limit, offset } = parsedPage.data;
      const paged = allAlerts.slice(offset, offset + limit);
      return res.status(200).json({
        success: true,
        data: paged,
        pagination: {
          limit,
          offset,
          total: allAlerts.length,
          hasMore: offset + paged.length < allAlerts.length,
        },
      });
    } catch (err: unknown) {
      return handleControllerError(err, res);
    }
  }

  /**
   * Resolve an alert (scoped to institution & owned section)
   */
  async resolveReconciliationAlert(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user || !user.institutionId) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      assertCan(user, "reconcile:marks", "marks", { institutionId: user.institutionId });
      const parsedId = ReconciliationAlertIdSchema.safeParse(req.params?.["id"]);
      if (!parsedId.success) {
        return res.status(400).json({
          success: false,
          error: parsedId.error.issues[0]?.message || "Invalid reconciliation alert ID format",
        });
      }
      const id = parsedId.data;
      const ok = await MarksReconciliationService.resolveAlert(id, {
        institutionId: user.institutionId,
        actorId: user.id,
        teacherId: user.role === "admin" ? undefined : user.id,
      });
      if (!ok) {
        return res.status(404).json({ success: false, error: "Alert not found or forbidden" });
      }
      return res.status(200).json({ success: true });
    } catch (err: unknown) {
      return handleControllerError(err, res);
    }
  }

  /**
   * Notifications query (scoped strictly to authenticated user & institution, paginated)
   */
  async getNotifications(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user || !user.institutionId) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      assertCan(user, "read:notification", "notification", { institutionId: user.institutionId });
      const rawQuery = (req.query || {}) as Record<string, unknown>;
      const parsedPage = PaginationQuerySchema.safeParse({
        limit: rawQuery["limit"] ?? 50,
        offset: rawQuery["offset"] ?? 0,
      });
      if (!parsedPage.success) {
        return res.status(400).json({
          success: false,
          error: parsedPage.error.issues[0]?.message || "Invalid pagination parameters",
        });
      }

      const notifications = await NotificationService.getNotificationsForUser(
        user.id,
        user.institutionId,
      );
      const { limit, offset } = parsedPage.data;
      const paged = notifications.slice(offset, offset + limit);
      return res.status(200).json({
        success: true,
        data: paged,
        pagination: {
          limit,
          offset,
          total: notifications.length,
          hasMore: offset + paged.length < notifications.length,
        },
      });
    } catch (err: unknown) {
      return handleControllerError(err, res);
    }
  }

  /**
   * Mark notification as read (ownership enforced)
   */
  async markNotificationRead(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user || !user.institutionId) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      assertCan(user, "update:notification", "notification", { institutionId: user.institutionId });
      const parsedId = NotificationIdSchema.safeParse(req.params?.["id"]);
      if (!parsedId.success) {
        return res.status(400).json({
          success: false,
          error: parsedId.error.issues[0]?.message || "Invalid notification ID format",
        });
      }
      const id = parsedId.data;
      const ok = await NotificationService.markAsRead(id, user.id, user.institutionId);
      if (!ok) {
        return res.status(404).json({ success: false, error: "Notification not found" });
      }
      return res.status(200).json({ success: true });
    } catch (err: unknown) {
      return handleControllerError(err, res);
    }
  }

  /**
   * Mark all notifications as read
   */
  async markAllNotificationsRead(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user || !user.institutionId) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      assertCan(user, "update:notification", "notification", { institutionId: user.institutionId });
      const ok = await NotificationService.markAllAsRead(user.id, user.institutionId);
      return res.status(200).json({ success: ok });
    } catch (err: unknown) {
      return handleControllerError(err, res);
    }
  }
}

export const verificationController = new VerificationController();

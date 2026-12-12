import { db } from "../academic/db";
import { AuthorizationError, assertCan } from "@handover/shared";
import { User } from "@handover/shared";
import { ControllerRequest, ControllerResponse } from "../auth/auth.controller";
import { VerificationQueueService } from "../../queues/verification.queue";
import { MarksReconciliationService } from "../../jobs/reconciliation.job";
import { NotificationService } from "./notification.service";
import { logger } from "../../config/logger";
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

      const { assignmentId, sectionId, submissionIds } = (req.body || {}) as {
        assignmentId?: string;
        sectionId?: string;
        submissionIds?: string[];
      };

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
        if (
          !Array.isArray(submissionIds) ||
          submissionIds.length === 0 ||
          submissionIds.length > 100 ||
          !submissionIds.every((id) => typeof id === "string" && id.trim().length > 0)
        ) {
          return res.status(400).json({
            success: false,
            error: "submissionIds must be an array of 1 to 100 non-empty submission IDs.",
          });
        }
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
      if (err instanceof AuthorizationError) {
        return res.status(err.status).json({ success: false, error: err.message });
      }
      logger.error("Controller error", err instanceof Error ? err : new Error(String(err)));
      return res.status(500).json({ success: false, error: "Internal server error" });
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

      const { batchId } = (req.query || {}) as { batchId?: string };
      const progress = await VerificationQueueService.getBatchProgress(batchId, {
        institutionId: user.institutionId,
        teacherId: user.role === "admin" ? undefined : user.id,
      });
      return res.status(200).json({ success: true, data: progress });
    } catch (err: unknown) {
      if (err instanceof AuthorizationError) {
        return res.status(err.status).json({ success: false, error: err.message });
      }
      logger.error("Controller error", err instanceof Error ? err : new Error(String(err)));
      return res.status(500).json({ success: false, error: "Internal server error" });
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

      const { sectionId, assignmentId } = (req.body || {}) as {
        sectionId?: string;
        assignmentId?: string;
      };
      if (!sectionId) {
        return res.status(400).json({ success: false, error: "Section ID is required" });
      }

      await db.assertSectionAccess(sectionId, user);

      const summary = await MarksReconciliationService.runReconciliation(
        sectionId,
        assignmentId,
        2,
        user.institutionId,
      );
      return res.status(200).json({ success: true, data: summary });
    } catch (err: unknown) {
      if (err instanceof AuthorizationError) {
        return res.status(err.status).json({ success: false, error: err.message });
      }
      logger.error("Controller error", err instanceof Error ? err : new Error(String(err)));
      return res.status(500).json({ success: false, error: "Internal server error" });
    }
  }

  /**
   * Get open Marks Reconciliation Alerts scoped to institution & teacher's owned sections
   */
  async getReconciliationAlerts(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user || !user.institutionId) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      assertCan(user, "reconcile:marks", "marks", { institutionId: user.institutionId });
      const { sectionId } = (req.query || {}) as { sectionId?: string };

      if (sectionId) {
        await db.assertSectionAccess(sectionId, user);
      }

      const alerts = await MarksReconciliationService.getOpenAlerts({
        institutionId: user.institutionId,
        teacherId: user.role === "admin" ? undefined : user.id,
        sectionId,
      });
      return res.status(200).json({ success: true, data: alerts });
    } catch (err: unknown) {
      if (err instanceof AuthorizationError) {
        return res.status(err.status).json({ success: false, error: err.message });
      }
      logger.error("Controller error", err instanceof Error ? err : new Error(String(err)));
      return res.status(500).json({ success: false, error: "Internal server error" });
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
      const { id } = req.params as { id: string };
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
      if (err instanceof AuthorizationError) {
        return res.status(err.status).json({ success: false, error: err.message });
      }
      logger.error("Controller error", err instanceof Error ? err : new Error(String(err)));
      return res.status(500).json({ success: false, error: "Internal server error" });
    }
  }

  /**
   * Notifications query (scoped strictly to authenticated user & institution)
   */
  async getNotifications(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user || !user.institutionId) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      const notifications = await NotificationService.getNotificationsForUser(
        user.id,
        user.institutionId,
      );
      return res.status(200).json({ success: true, data: notifications });
    } catch (err: unknown) {
      logger.error("Controller error", err instanceof Error ? err : new Error(String(err)));
      return res.status(500).json({ success: false, error: "Internal server error" });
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

      const { id } = req.params as { id: string };
      const ok = await NotificationService.markAsRead(id, user.id, user.institutionId);
      if (!ok) {
        return res.status(404).json({ success: false, error: "Notification not found" });
      }
      return res.status(200).json({ success: true });
    } catch (err: unknown) {
      logger.error("Controller error", err instanceof Error ? err : new Error(String(err)));
      return res.status(500).json({ success: false, error: "Internal server error" });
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

      const ok = await NotificationService.markAllAsRead(user.id, user.institutionId);
      return res.status(200).json({ success: ok });
    } catch (err: unknown) {
      logger.error("Controller error", err instanceof Error ? err : new Error(String(err)));
      return res.status(500).json({ success: false, error: "Internal server error" });
    }
  }
}

export const verificationController = new VerificationController();

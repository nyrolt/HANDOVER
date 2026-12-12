import crypto from "node:crypto";
import { sql } from "../../config/database";

export type NotificationDbType =
  | "submission_received"
  | "verification_completed"
  | "needs_review"
  | "invalid_file"
  | "resubmission_required"
  | "processing_failed"
  | "marks_pending"
  | "marks_reconciliation"
  | "general";

export interface NotificationRecord {
  id: string;
  institution_id: string;
  recipient_user_id: string;
  recipient_role: "teacher" | "student" | "admin";
  title: string;
  message: string;
  type: NotificationDbType;
  related_assignment_id: string | null;
  related_submission_id: string | null;
  is_read: boolean;
  read_at: string | Date | null;
  created_at: string | Date;
  // Canonical camelCase aliases for frontend DTO consumers
  institutionId?: string;
  recipientUserId?: string;
  recipientRole?: "teacher" | "student" | "admin";
  relatedAssignmentId?: string | null;
  relatedSubmissionId?: string | null;
  isRead?: boolean;
  readAt?: string | null;
  createdAt?: string;
}

function mapNotificationRow(r: NotificationRecord): NotificationRecord {
  const isRead = Boolean(r.is_read);
  const createdAt =
    r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at);
  const readAt = r.read_at
    ? r.read_at instanceof Date
      ? r.read_at.toISOString()
      : String(r.read_at)
    : null;

  return {
    ...r,
    is_read: isRead,
    institutionId: r.institution_id,
    recipientUserId: r.recipient_user_id,
    recipientRole: r.recipient_role,
    relatedAssignmentId: r.related_assignment_id ?? null,
    relatedSubmissionId: r.related_submission_id ?? null,
    isRead,
    readAt,
    createdAt,
  };
}

const VALID_TYPES = new Set<NotificationDbType>([
  "submission_received",
  "verification_completed",
  "needs_review",
  "invalid_file",
  "resubmission_required",
  "processing_failed",
  "marks_pending",
  "marks_reconciliation",
  "general",
]);

function mapNotificationType(raw?: string): NotificationDbType {
  if (raw && VALID_TYPES.has(raw as NotificationDbType)) {
    return raw as NotificationDbType;
  }
  if (raw === "reconciliation") return "marks_reconciliation";
  if (raw === "warning" || raw === "error") return "needs_review";
  return "general";
}

export class NotificationService {
  /**
   * Dispatches a persistent notification strictly inside Postgres.
   */
  public static async createNotification(params: {
    institutionId: string;
    userId: string;
    role: "teacher" | "student" | "admin" | "all";
    title: string;
    message: string;
    type?: string;
    relatedAssignmentId?: string | null;
    relatedSubmissionId?: string | null;
    link?: string;
    metadata?: Record<string, unknown>;
  }): Promise<NotificationRecord> {
    const id = `notif_${crypto.randomUUID()}`;
    const dbRole: "teacher" | "student" | "admin" = params.role === "all" ? "student" : params.role;
    const dbType = mapNotificationType(params.type);
    const relatedAssignmentId =
      params.relatedAssignmentId ??
      (typeof params.metadata?.["assignmentId"] === "string"
        ? params.metadata["assignmentId"]
        : null);
    const relatedSubmissionId =
      params.relatedSubmissionId ??
      (typeof params.metadata?.["submissionId"] === "string"
        ? params.metadata["submissionId"]
        : null);

    const rows = (await sql<NotificationRecord[]>`
      INSERT INTO public.notifications (
        id,
        institution_id,
        recipient_user_id,
        recipient_role,
        title,
        message,
        type,
        related_assignment_id,
        related_submission_id,
        is_read,
        created_at
      )
      VALUES (
        ${id},
        ${params.institutionId},
        ${params.userId},
        ${dbRole},
        ${params.title},
        ${params.message},
        ${dbType},
        ${relatedAssignmentId},
        ${relatedSubmissionId},
        false,
        NOW()
      )
      RETURNING *
    `) as NotificationRecord[];

    const created = rows[0];
    if (!created) {
      throw new Error("Failed to persist notification");
    }
    return mapNotificationRow(created);
  }

  /**
   * Retrieves notifications scoped to the recipient user within their institution.
   */
  public static async getNotificationsForUser(
    userId: string,
    institutionId: string,
    limit = 50,
    offset = 0,
  ): Promise<NotificationRecord[]> {
    const safeLimit = Math.min(Math.max(1, Math.trunc(limit)), 100);
    const safeOffset = Math.max(0, Math.trunc(offset));
    const rows = (await sql<NotificationRecord[]>`
      SELECT
        id,
        institution_id,
        recipient_user_id,
        recipient_role,
        title,
        message,
        type,
        related_assignment_id,
        related_submission_id,
        is_read,
        read_at,
        created_at
      FROM public.notifications
      WHERE institution_id = ${institutionId}
        AND recipient_user_id = ${userId}
      ORDER BY created_at DESC
      LIMIT ${safeLimit}
      OFFSET ${safeOffset}
    `) as NotificationRecord[];

    return rows.map(mapNotificationRow);
  }

  /**
   * Marks a notification as read only if owned by the requesting user & institution.
   */
  public static async markAsRead(
    notificationId: string,
    userId: string,
    institutionId: string,
  ): Promise<boolean> {
    const updated = await sql`
      UPDATE public.notifications
      SET is_read = true, read_at = NOW()
      WHERE id = ${notificationId}
        AND recipient_user_id = ${userId}
        AND institution_id = ${institutionId}
      RETURNING id
    `;
    return updated.length > 0;
  }

  /**
   * Marks all notifications as read for a user inside their institution.
   */
  public static async markAllAsRead(userId: string, institutionId: string): Promise<boolean> {
    await sql`
      UPDATE public.notifications
      SET is_read = true, read_at = NOW()
      WHERE recipient_user_id = ${userId}
        AND institution_id = ${institutionId}
        AND is_read = false
    `;
    return true;
  }
}

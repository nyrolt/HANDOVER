import { db, DomainError } from "./db";
import { AuthorizationError, assertCan } from "@handover/shared";
import { logger } from "../../config/logger";
import { SectionIdSchema, UpdateStudentMarksSchema } from "@handover/shared";
import { User, StudentMarks } from "@handover/shared";
import { ControllerRequest, ControllerResponse } from "../auth/auth.controller";

function sendMarksError(res: ControllerResponse, err: unknown, fallbackMessage: string) {
  if (err instanceof AuthorizationError) {
    return res.status(err.status).json({ success: false, error: err.message });
  }
  if (err instanceof DomainError) {
    return res.status(err.status).json({ success: false, error: err.message });
  }
  if (err instanceof Error && err.name === "ZodError") {
    return res.status(400).json({ success: false, error: "Invalid request payload" });
  }
  const pgCode = (err as { code?: string })?.code;
  if (pgCode === "23505") {
    return res.status(409).json({ success: false, error: "A conflicting record already exists." });
  }
  if (pgCode === "23503") {
    return res.status(400).json({ success: false, error: "Referenced record does not exist." });
  }
  logger.error(fallbackMessage, err instanceof Error ? err : new Error(String(err)));
  return res.status(500).json({ success: false, error: "Internal server error" });
}

export class MarksController {
  /**
   * Get marks spreadsheet for an owned section (Teacher / Admin in institution)
   */
  async getSectionMarks(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      const parsedSectionId = SectionIdSchema.safeParse(req.params?.["sectionId"]);
      if (!parsedSectionId.success) {
        return res.status(400).json({
          success: false,
          error: parsedSectionId.error.issues[0]?.message || "Invalid section ID format",
        });
      }
      const sectionId = parsedSectionId.data;

      assertCan(user, "read:marks", "marks", { institutionId: user.institutionId, sectionId });
      const marks = await db.getMarks(sectionId, user);
      return res.status(200).json({ success: true, data: marks });
    } catch (err: unknown) {
      return sendMarksError(res, err, "Failed to load marks");
    }
  }

  /**
   * Update student marks with strict [0, 20] validation and ownership enforcement
   */
  async updateMarks(
    req: ControllerRequest<{ studentId: string; marks: Partial<StudentMarks> }>,
    res: ControllerResponse,
  ) {
    try {
      const user = req.user as User;
      if (!user) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      const { studentId, marks } = req.body || {};
      if (!studentId || !marks) {
        return res
          .status(400)
          .json({ success: false, error: "Student ID and marks payload required" });
      }

      const parsed = UpdateStudentMarksSchema.safeParse(marks);
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: parsed.error.issues[0]?.message || "Invalid marks field or range",
        });
      }

      assertCan(user, "update:marks", "marks", { institutionId: user.institutionId });
      const updated = await db.updateStudentMarks(studentId, parsed.data, user);
      return res.status(200).json({ success: true, data: updated });
    } catch (err: unknown) {
      return sendMarksError(res, err, "Failed to update marks");
    }
  }

  /**
   * Bulk save marks spreadsheet inside a single Postgres transaction
   */
  async bulkUpdateMarks(
    req: ControllerRequest<{
      updates: Array<{ studentId: string; marks: Partial<StudentMarks> }>;
    }>,
    res: ControllerResponse,
  ) {
    try {
      const user = req.user as User;
      if (!user) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      assertCan(user, "update:marks", "marks", { institutionId: user.institutionId });
      const { updates } = req.body || {};
      if (!Array.isArray(updates) || updates.length === 0) {
        return res.status(400).json({ success: false, error: "Non-empty updates array required" });
      }
      if (updates.length > 500) {
        return res.status(400).json({
          success: false,
          error: "Bulk marks update cannot exceed 500 records per request",
        });
      }

      for (const item of updates) {
        if (!item?.studentId || !item?.marks) {
          return res.status(400).json({ success: false, error: "Invalid update item" });
        }
        const parsed = UpdateStudentMarksSchema.safeParse(item.marks);
        if (!parsed.success) {
          return res.status(400).json({
            success: false,
            error: parsed.error.issues[0]?.message || "Invalid marks value",
          });
        }
      }

      const results = await db.bulkUpdateMarks(updates, user);
      return res.status(200).json({ success: true, data: results });
    } catch (err: unknown) {
      return sendMarksError(res, err, "Failed to bulk update marks");
    }
  }

  /**
   * Get student's personal verified marks (Student only, read-only)
   */
  async getMyVerifiedMarks(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      const student = await db.getActiveStudentForUser(user);
      if (!student) {
        return res.status(404).json({ success: false, error: "Active student profile not found" });
      }

      assertCan(user, "read:marks", "marks", {
        institutionId: user.institutionId,
        studentId: student.id,
        targetStudentId: student.id,
      });

      const marks = await db.getStudentMarks(student.id, user);
      return res.status(200).json({ success: true, data: marks });
    } catch (err: unknown) {
      return sendMarksError(res, err, "Failed to fetch marks");
    }
  }
}

export const marksController = new MarksController();

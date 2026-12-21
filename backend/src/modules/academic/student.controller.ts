import { db, DomainError } from "./db";
import { getStudentDashboardData } from "./student.service";
import { AuthorizationError, assertCan } from "@handover/shared";
import { PaginationQuerySchema, SubmitGroupProposalSchema } from "@handover/shared";
import { logger } from "../../config/logger";
import { User } from "@handover/shared";
import { ControllerRequest, ControllerResponse } from "../auth/auth.controller";

function sendStudentError(res: ControllerResponse, err: unknown, fallbackMessage: string) {
  if (err instanceof AuthorizationError) {
    return res.status(err.status).json({ success: false, error: err.message });
  }
  if (err instanceof DomainError) {
    return res.status(err.status).json({ success: false, error: err.message });
  }
  logger.error("Student controller error", err instanceof Error ? err : new Error(String(err)), {
    fallbackMessage,
  });
  return res.status(500).json({ success: false, error: "Internal server error" });
}

export class StudentController {
  /**
   * Get student's dashboard summary and enrollment info
   */
  async getDashboard(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }
      if (user.role !== "student") {
        return res.status(403).json({ success: false, error: "Forbidden: Requires student role" });
      }

      const summary = await getStudentDashboardData(user, req.studentProfile);
      if (!summary) {
        return res.status(404).json({ success: false, error: "Active student profile not found" });
      }

      return res.status(200).json({ success: true, data: summary });
    } catch (err: unknown) {
      return sendStudentError(res, err, "Failed to load student dashboard");
    }
  }

  /**
   * Get enrolled section's coursework assignments
   */
  async getAssignments(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      const student = req.studentProfile ?? (await db.getActiveStudentForUser(user));
      if (!student) {
        return res.status(404).json({ success: false, error: "Active student profile not found" });
      }

      const parsedPage = PaginationQuerySchema.safeParse({
        limit: req.query?.["limit"] ?? 100,
        offset: req.query?.["offset"] ?? 0,
      });
      if (!parsedPage.success) {
        return res.status(400).json({
          success: false,
          error: parsedPage.error.issues[0]?.message || "Invalid pagination parameters",
        });
      }
      assertCan(user, "read:assignment", "assignment", {
        institutionId: user.institutionId,
        sectionId: student.sectionId,
      });
      const assignments = await db.getAssignments(user, student.sectionId, student);
      const { limit, offset } = parsedPage.data;
      const paged = assignments.slice(offset, offset + limit);
      return res.status(200).json({
        success: true,
        data: paged,
        pagination: {
          limit,
          offset,
          total: assignments.length,
          hasMore: offset + paged.length < assignments.length,
        },
      });
    } catch (err: unknown) {
      return sendStudentError(res, err, "Failed to load assignments");
    }
  }

  /**
   * Get verified continuous evaluation marks (read-only)
   */
  async getMarks(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      const student = req.studentProfile ?? (await db.getActiveStudentForUser(user));
      if (!student) {
        return res.status(404).json({ success: false, error: "Active student profile not found" });
      }

      assertCan(user, "read:marks", "marks", {
        institutionId: user.institutionId,
        studentId: student.id,
        targetStudentId: student.id,
      });
      const marks = await db.getStudentMarks(student.id, user, student);
      return res.status(200).json({ success: true, data: marks });
    } catch (err: unknown) {
      return sendStudentError(res, err, "Failed to load marks");
    }
  }

  /**
   * Get project group and section teams
   */
  async getProjectGroup(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      const student = req.studentProfile ?? (await db.getActiveStudentForUser(user));
      if (!student) {
        return res.status(404).json({ success: false, error: "Active student profile not found" });
      }

      assertCan(user, "read:group", "projectGroup", {
        institutionId: user.institutionId,
        sectionId: student.sectionId,
      });
      const [groups, requests, availableClassmates] = await Promise.all([
        db.getProjectGroups(user, student.sectionId, student),
        db.getGroupRequests(user, student.sectionId, student),
        db.getUnassignedSectionClassmates(user, student),
      ]);
      const myGroup =
        groups.find(
          (g) =>
            g.id === student.projectGroupId || g.members.some((m) => m.studentId === student.id),
        ) || null;
      const pendingRequest =
        requests.find((r) => r.studentId === student.id && r.status === "Pending") || null;

      return res.status(200).json({
        success: true,
        data: {
          myGroup,
          sectionGroups: groups,
          pendingRequest,
          availableClassmates,
        },
      });
    } catch (err: unknown) {
      return sendStudentError(res, err, "Failed to load project group");
    }
  }

  /**
   * Propose a new collaborative project group (members must belong to same section)
   */
  async proposeProjectGroup(
    req: ControllerRequest<{
      proposedGroupName: string;
      proposedTitle: string;
      partnerStudentIds?: string[];
    }>,
    res: ApiResponse,
  ) {
    try {
      const user = req.user as User;
      if (!user) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      const student = await db.getActiveStudentForUser(user);
      if (!student) {
        return res.status(404).json({ success: false, error: "Active student profile not found" });
      }

      assertCan(user, "propose:group", "groupRequest", {
        institutionId: user.institutionId,
        sectionId: student.sectionId,
      });

      const parsed = SubmitGroupProposalSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: parsed.error.issues[0]?.message || "Invalid group proposal payload",
        });
      }

      const request = await db.submitGroupRequest(
        {
          proposedGroupName: parsed.data.proposedGroupName,
          proposedProjectTitle: parsed.data.proposedTitle,
          partnerStudentIds: parsed.data.partnerStudentIds,
        },
        user,
      );

      return res.status(201).json({ success: true, data: request });
    } catch (err: unknown) {
      return sendStudentError(res, err, "Failed to propose group");
    }
  }

  /**
   * Get section announcements
   */
  async getAnnouncements(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      const student = req.studentProfile ?? (await db.getActiveStudentForUser(user));
      if (!student) {
        return res.status(404).json({ success: false, error: "Active student profile not found" });
      }

      const parsedPage = PaginationQuerySchema.safeParse({
        limit: req.query?.["limit"] ?? 100,
        offset: req.query?.["offset"] ?? 0,
      });
      if (!parsedPage.success) {
        return res.status(400).json({
          success: false,
          error: parsedPage.error.issues[0]?.message || "Invalid pagination parameters",
        });
      }
      assertCan(user, "read:announcement", "announcement", {
        institutionId: user.institutionId,
        sectionId: student.sectionId,
      });
      const announcements = await db.getAnnouncements(user, student.sectionId, student);
      const { limit, offset } = parsedPage.data;
      const paged = announcements.slice(offset, offset + limit);
      return res.status(200).json({
        success: true,
        data: paged,
        pagination: {
          limit,
          offset,
          total: announcements.length,
          hasMore: offset + paged.length < announcements.length,
        },
      });
    } catch (err: unknown) {
      return sendStudentError(res, err, "Failed to load announcements");
    }
  }
}

export type ApiResponse<T = unknown> = ControllerResponse<T>;
export type ApiRequest<T = unknown> = ControllerRequest<T>;

export const studentController = new StudentController();

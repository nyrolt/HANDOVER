import { db, DomainError } from "./db";
import { sql } from "../../config/database";
import { z } from "zod";
import {
  generateSectionMarksCSV,
  getSectionSpreadsheetRows,
  parseAndImportCSV,
} from "./teacher.service";
import { AuthorizationError, assertCan } from "@handover/shared";
import { logger } from "../../config/logger";
import {
  AnnouncementIdSchema,
  AssignmentIdSchema,
  CreateAnnouncementSchema,
  CreateAssignmentSchema,
  CreateProjectGroupSchema,
  CreateSectionSchema,
  CreateStudentSchema,
  GroupRequestIdSchema,
  ImportCsvSchema,
  PaginationQuerySchema,
  ProjectGroupIdSchema,
  ProjectGroupMemberMutationSchema,
  ReviewGroupProposalSchema,
  SectionIdSchema,
  StudentIdSchema,
  UpdateAssignmentSchema,
  UpdateProjectGroupSchema,
  UpdateProjectGroupStatusSchema,
  UpdateSectionSchema,
  UpdateStudentSchema,
} from "@handover/shared";
import type { User } from "@handover/shared";
import { ControllerRequest, ControllerResponse } from "../auth/auth.controller";

function sendControllerError(res: ControllerResponse, err: unknown, fallbackMessage: string) {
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

export class TeacherController {
  public static async getSections(user: User) {
    assertCan(user, "read:section", "section", { institutionId: user.institutionId });
    return db.getSections(user);
  }

  public static async createSection(
    user: User,
    data: {
      sectionName: string;
      courseName: string;
      academicYear: string;
    },
  ) {
    assertCan(user, "create:section", "section", { institutionId: user.institutionId });
    const parsed = CreateSectionSchema.safeParse(data);
    if (!parsed.success) {
      throw new DomainError(parsed.error.issues[0]?.message || "Invalid section input", 400);
    }
    return db.createSection(
      parsed.data as { sectionName: string; courseName: string; academicYear: string },
      user,
    );
  }

  public static async getSpreadsheet(user: User, sectionId: string) {
    assertCan(user, "read:student", "student", { institutionId: user.institutionId, sectionId });
    return getSectionSpreadsheetRows(sectionId, user);
  }

  public static async importStudentsCSV(user: User, sectionId: string, csvContent: string) {
    assertCan(user, "create:student", "student", { institutionId: user.institutionId, sectionId });
    return parseAndImportCSV(csvContent, sectionId, user);
  }

  public static async getAssignments(user: User, sectionId?: string) {
    assertCan(user, "read:assignment", "assignment", {
      institutionId: user.institutionId,
      sectionId,
    });
    return db.getAssignments(user, sectionId);
  }

  public static async createAssignment(
    user: User,
    data: {
      title: string;
      subject: string;
      description: string;
      sectionId: string;
      deadline: string;
    },
  ) {
    const parsed = CreateAssignmentSchema.safeParse(data);
    if (!parsed.success) {
      throw new DomainError(parsed.error.issues[0]?.message || "Invalid assignment input", 400);
    }
    const validated = parsed.data as {
      title: string;
      subject: string;
      description: string;
      sectionId: string;
      deadline: string;
    };
    assertCan(user, "create:assignment", "assignment", {
      institutionId: user.institutionId,
      sectionId: validated.sectionId,
    });
    return db.createAssignment(validated, user);
  }

  public static async getProjectGroups(user: User, sectionId?: string) {
    assertCan(user, "read:group", "projectGroup", { institutionId: user.institutionId, sectionId });
    return db.getProjectGroups(user, sectionId);
  }

  public static async reviewGroupProposal(
    user: User,
    requestId: string,
    status: "Approved" | "Rejected",
    feedback?: string,
  ) {
    assertCan(user, "review:proposal", "groupRequest", { institutionId: user.institutionId });
    return db.reviewGroupRequest(requestId, status, feedback, user);
  }

  // API HTTP Handlers
  async getDashboard(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      assertCan(user, "read:section", "section", { institutionId: user.institutionId });
      const stats = await db.getTeacherDashboardStats(user);
      return res.status(200).json({ success: true, data: stats });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to load dashboard");
    }
  }

  async getActivity(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      assertCan(user, "read:section", "section", { institutionId: user.institutionId });
      const rawLimit = req.query?.["limit"];
      const parsedLimit = rawLimit ? Number(rawLimit) : 30;
      const limit = Number.isFinite(parsedLimit) ? parsedLimit : 30;
      const logs = await db.getRecentActivityLogs(user, limit);
      return res.status(200).json({ success: true, data: logs });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to load activity logs");
    }
  }

  async getSections(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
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
      const sections = await TeacherController.getSections(user);
      const { limit, offset } = parsedPage.data;
      const paged = sections.slice(offset, offset + limit);
      return res.status(200).json({
        success: true,
        data: paged,
        pagination: {
          limit,
          offset,
          total: sections.length,
          hasMore: offset + paged.length < sections.length,
        },
      });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to load sections");
    }
  }

  async createSection(
    req: ControllerRequest<{ sectionName: string; courseName: string; academicYear: string }>,
    res: ControllerResponse,
  ) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const section = await TeacherController.createSection(user, req.body);
      return res.status(201).json({ success: true, data: section });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to create section");
    }
  }

  async updateSection(
    req: ControllerRequest<{
      sectionName?: string | undefined;
      courseName?: string | undefined;
      academicYear?: string | undefined;
    }>,
    res: ControllerResponse,
  ) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedSectionId = SectionIdSchema.safeParse(req.params?.["sectionId"]);
      if (!parsedSectionId.success) {
        return res.status(400).json({
          success: false,
          error: parsedSectionId.error.issues[0]?.message || "Invalid section ID format",
        });
      }
      const sectionId = parsedSectionId.data;
      assertCan(user, "update:section", "section", {
        institutionId: user.institutionId,
        sectionId,
      });
      const parsed = UpdateSectionSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: parsed.error.issues[0]?.message || "Invalid section update payload",
        });
      }
      const updated = await db.updateSection(sectionId, parsed.data, user);
      return res.status(200).json({ success: true, data: updated });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to update section");
    }
  }

  async getSectionStudents(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedSectionId = SectionIdSchema.safeParse(req.params?.["sectionId"]);
      if (!parsedSectionId.success) {
        return res.status(400).json({
          success: false,
          error: parsedSectionId.error.issues[0]?.message || "Invalid section ID format",
        });
      }
      const rows = await TeacherController.getSpreadsheet(user, parsedSectionId.data);
      return res.status(200).json({ success: true, data: rows });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to load students");
    }
  }

  async addStudent(
    req: ControllerRequest<{
      name: string;
      email: string;
      rollNumber: string;
      sectionId: string;
      projectGroupId?: string;
    }>,
    res: ControllerResponse,
  ) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsed = CreateStudentSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: parsed.error.issues[0]?.message || "Invalid student data",
        });
      }
      const validated = parsed.data as {
        name: string;
        email: string;
        rollNumber: string;
        sectionId: string;
        projectGroupId?: string;
      };
      assertCan(user, "create:student", "student", {
        institutionId: user.institutionId,
        sectionId: validated.sectionId,
      });
      const student = await db.addStudent(validated, user);
      return res.status(201).json({ success: true, data: student });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to add student");
    }
  }

  async updateStudent(
    req: ControllerRequest<{
      name?: string | undefined;
      email?: string | undefined;
      rollNumber?: string | undefined;
    }>,
    res: ControllerResponse,
  ) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedStudentId = StudentIdSchema.safeParse(req.params?.["studentId"]);
      if (!parsedStudentId.success) {
        return res.status(400).json({
          success: false,
          error: parsedStudentId.error.issues[0]?.message || "Invalid student ID format",
        });
      }
      const studentId = parsedStudentId.data;
      assertCan(user, "update:student", "student", { institutionId: user.institutionId });
      const parsed = UpdateStudentSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: parsed.error.issues[0]?.message || "Invalid update payload",
        });
      }

      const updated = await db.updateStudent(studentId, parsed.data, user);
      return res.status(200).json({ success: true, data: updated });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to update student");
    }
  }

  async removeStudent(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedStudentId = StudentIdSchema.safeParse(req.params?.["studentId"]);
      if (!parsedStudentId.success) {
        return res.status(400).json({
          success: false,
          error: parsedStudentId.error.issues[0]?.message || "Invalid student ID format",
        });
      }
      const studentId = parsedStudentId.data;
      assertCan(user, "delete:student", "student", { institutionId: user.institutionId });
      await db.deleteStudent(studentId, user);
      return res.status(200).json({ success: true });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to delete student");
    }
  }

  async createAssignment(
    req: ControllerRequest<{
      title: string;
      subject: string;
      description: string;
      sectionId: string;
      deadline: string;
    }>,
    res: ControllerResponse,
  ) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const assignment = await TeacherController.createAssignment(user, req.body);
      return res.status(201).json({ success: true, data: assignment });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to create assignment");
    }
  }

  async createProjectGroup(
    req: ControllerRequest<{
      groupName: string;
      projectTitle: string;
      sectionId: string;
      projectDescription?: string;
      guideName?: string;
      memberStudentIds?: string[];
      members?: Array<{ studentId: string }>;
    }>,
    res: ControllerResponse,
  ) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });

      const bodyObj = (req.body || {}) as Record<string, unknown>;
      const derivedMemberIds = Array.isArray(bodyObj["memberStudentIds"])
        ? (bodyObj["memberStudentIds"] as string[])
        : Array.isArray(bodyObj["members"])
          ? (bodyObj["members"] as Array<{ studentId?: string }>)
              .map((m) => m.studentId)
              .filter((id): id is string => typeof id === "string" && id.length > 0)
          : undefined;

      const parsed = CreateProjectGroupSchema.safeParse({
        groupName: bodyObj["groupName"],
        projectTitle: bodyObj["projectTitle"],
        sectionId: bodyObj["sectionId"],
        projectDescription: bodyObj["projectDescription"],
        guideName: bodyObj["guideName"],
        memberStudentIds: derivedMemberIds,
      });
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: parsed.error.issues[0]?.message || "Invalid group input",
        });
      }

      assertCan(user, "create:group", "projectGroup", {
        institutionId: user.institutionId,
        sectionId: parsed.data.sectionId,
      });

      const group = await db.createProjectGroup(
        {
          groupName: parsed.data.groupName,
          projectTitle: parsed.data.projectTitle,
          sectionId: parsed.data.sectionId,
          projectDescription: parsed.data.projectDescription,
          guide: parsed.data.guideName,
          memberStudentIds: parsed.data.memberStudentIds,
        },
        user,
      );
      return res.status(201).json({ success: true, data: group });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to create group");
    }
  }

  async setProjectGroupStatus(
    req: ControllerRequest<{ status: "In Progress" | "Completed" | "Pending Review" }>,
    res: ControllerResponse,
  ) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      assertCan(user, "update:group", "projectGroup", { institutionId: user.institutionId });
      const parsedGroupId = ProjectGroupIdSchema.safeParse(req.params?.["groupId"]);
      if (!parsedGroupId.success) {
        return res.status(400).json({
          success: false,
          error: parsedGroupId.error.issues[0]?.message || "Invalid project group ID format",
        });
      }
      const groupId = parsedGroupId.data;
      const parsed = UpdateProjectGroupStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: parsed.error.issues[0]?.message || "Invalid project group status",
        });
      }
      const updated = await db.updateProjectGroupStatus(groupId, parsed.data.status, user);
      return res.status(200).json({ success: true, data: updated });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to update project status");
    }
  }

  async updateProjectGroup(
    req: ControllerRequest<{
      groupName?: string | undefined;
      projectTitle?: string | undefined;
      projectDescription?: string | undefined;
      guideName?: string | undefined;
      projectMarks?: number | undefined;
      status?: "In Progress" | "Completed" | "Pending Review" | undefined;
      memberStudentIds?: string[] | undefined;
    }>,
    res: ControllerResponse,
  ) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedGroupId = ProjectGroupIdSchema.safeParse(req.params?.["groupId"]);
      if (!parsedGroupId.success) {
        return res.status(400).json({
          success: false,
          error: parsedGroupId.error.issues[0]?.message || "Invalid project group ID format",
        });
      }
      const groupId = parsedGroupId.data;
      assertCan(user, "update:group", "projectGroup", { institutionId: user.institutionId });
      const parsed = UpdateProjectGroupSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: parsed.error.issues[0]?.message || "Invalid project group update payload",
        });
      }
      const updated = await db.updateProjectGroup(
        groupId,
        {
          groupName: parsed.data.groupName,
          projectTitle: parsed.data.projectTitle,
          projectDescription: parsed.data.projectDescription,
          guide: parsed.data.guideName,
          projectMarks: parsed.data.projectMarks,
          status: parsed.data.status,
          memberStudentIds: parsed.data.memberStudentIds,
        },
        user,
      );
      return res.status(200).json({ success: true, data: updated });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to update project group");
    }
  }

  async addProjectGroupMember(
    req: ControllerRequest<{ studentId: string }>,
    res: ControllerResponse,
  ) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedGroupId = ProjectGroupIdSchema.safeParse(req.params?.["groupId"]);
      if (!parsedGroupId.success) {
        return res.status(400).json({
          success: false,
          error: parsedGroupId.error.issues[0]?.message || "Invalid project group ID format",
        });
      }
      const groupId = parsedGroupId.data;
      assertCan(user, "update:group", "projectGroup", { institutionId: user.institutionId });
      const parsed = ProjectGroupMemberMutationSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: parsed.error.issues[0]?.message || "Invalid member payload",
        });
      }
      const updated = await db.addProjectGroupMember(groupId, parsed.data.studentId, user);
      return res.status(200).json({ success: true, data: updated });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to add member to project group");
    }
  }

  async removeProjectGroupMember(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedGroupId = ProjectGroupIdSchema.safeParse(req.params?.["groupId"]);
      if (!parsedGroupId.success) {
        return res.status(400).json({
          success: false,
          error: parsedGroupId.error.issues[0]?.message || "Invalid project group ID format",
        });
      }
      const parsedStudentId = StudentIdSchema.safeParse(req.params?.["studentId"]);
      if (!parsedStudentId.success) {
        return res.status(400).json({
          success: false,
          error: parsedStudentId.error.issues[0]?.message || "Invalid student ID format",
        });
      }
      const groupId = parsedGroupId.data;
      const studentId = parsedStudentId.data;
      assertCan(user, "update:group", "projectGroup", { institutionId: user.institutionId });
      const updated = await db.removeProjectGroupMember(groupId, studentId, user);
      return res.status(200).json({ success: true, data: updated });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to remove member from project group");
    }
  }

  async deleteProjectGroup(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedGroupId = ProjectGroupIdSchema.safeParse(req.params?.["groupId"]);
      if (!parsedGroupId.success) {
        return res.status(400).json({
          success: false,
          error: parsedGroupId.error.issues[0]?.message || "Invalid project group ID format",
        });
      }
      const groupId = parsedGroupId.data;
      assertCan(user, "delete:group", "projectGroup", { institutionId: user.institutionId });
      await db.deleteProjectGroup(groupId, user);
      return res.status(200).json({ success: true });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to delete project group");
    }
  }

  async createAnnouncement(
    req: ControllerRequest<{
      title: string;
      content: string;
      sectionId: string;
      priority?: "low" | "normal" | "high" | "important";
    }>,
    res: ControllerResponse,
  ) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsed = CreateAnnouncementSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: parsed.error.issues[0]?.message || "Invalid announcement input",
        });
      }
      assertCan(user, "create:announcement", "announcement", {
        institutionId: user.institutionId,
        sectionId: parsed.data.sectionId,
      });
      const announcement = await db.createAnnouncement(
        {
          title: parsed.data.title,
          message: parsed.data.content,
          sectionId: parsed.data.sectionId,
          priority:
            parsed.data.priority === "high" || parsed.data.priority === "important"
              ? "important"
              : "normal",
        },
        user,
      );
      return res.status(201).json({ success: true, data: announcement });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to create announcement");
    }
  }

  async deleteSection(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedSectionId = SectionIdSchema.safeParse(req.params?.["sectionId"]);
      if (!parsedSectionId.success) {
        return res.status(400).json({
          success: false,
          error: parsedSectionId.error.issues[0]?.message || "Invalid section ID format",
        });
      }
      const sectionId = parsedSectionId.data;
      assertCan(user, "delete:section", "section", {
        institutionId: user.institutionId,
        sectionId,
      });
      await db.deleteSection(sectionId, user);
      return res.status(200).json({ success: true });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to delete section");
    }
  }

  async getAssignments(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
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
      const rawSectionId = req.query?.["sectionId"];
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
      assertCan(user, "read:assignment", "assignment", {
        institutionId: user.institutionId,
        sectionId,
      });
      const assignments = await db.getAssignments(user, sectionId);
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
      return sendControllerError(res, err, "Failed to load assignments");
    }
  }

  async updateAssignment(
    req: ControllerRequest<{
      title?: string | undefined;
      subject?: string | undefined;
      description?: string | undefined;
      sectionId?: string | undefined;
      deadline?: string | undefined;
      status?: "Active" | "Closed" | undefined;
    }>,
    res: ControllerResponse,
  ) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedAssignmentId = AssignmentIdSchema.safeParse(req.params?.["assignmentId"]);
      if (!parsedAssignmentId.success) {
        return res.status(400).json({
          success: false,
          error: parsedAssignmentId.error.issues[0]?.message || "Invalid assignment ID format",
        });
      }
      const assignmentId = parsedAssignmentId.data;
      assertCan(user, "update:assignment", "assignment", { institutionId: user.institutionId });
      const parsed = UpdateAssignmentSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: parsed.error.issues[0]?.message || "Invalid assignment update payload",
        });
      }
      const updated = await db.updateAssignment(assignmentId, parsed.data, user);
      return res.status(200).json({ success: true, data: updated });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to update assignment");
    }
  }

  async deleteAssignment(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedAssignmentId = AssignmentIdSchema.safeParse(req.params?.["assignmentId"]);
      if (!parsedAssignmentId.success) {
        return res.status(400).json({
          success: false,
          error: parsedAssignmentId.error.issues[0]?.message || "Invalid assignment ID format",
        });
      }
      const assignmentId = parsedAssignmentId.data;
      assertCan(user, "delete:assignment", "assignment", { institutionId: user.institutionId });
      await db.deleteAssignment(assignmentId, user);
      return res.status(200).json({ success: true });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to delete assignment");
    }
  }

  async getAnnouncements(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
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
      const rawSectionId = req.query?.["sectionId"];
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
      assertCan(user, "read:announcement", "announcement", {
        institutionId: user.institutionId,
        sectionId,
      });
      const announcements = await db.getAnnouncements(user, sectionId);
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
      return sendControllerError(res, err, "Failed to load announcements");
    }
  }

  async deleteAnnouncement(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedAnnouncementId = AnnouncementIdSchema.safeParse(req.params?.["announcementId"]);
      if (!parsedAnnouncementId.success) {
        return res.status(400).json({
          success: false,
          error: parsedAnnouncementId.error.issues[0]?.message || "Invalid announcement ID format",
        });
      }
      const announcementId = parsedAnnouncementId.data;
      assertCan(user, "delete:announcement", "announcement", { institutionId: user.institutionId });
      await db.deleteAnnouncement(announcementId, user);
      return res.status(200).json({ success: true });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to delete announcement");
    }
  }

  async getProjectGroups(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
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
      const rawSectionId = req.query?.["sectionId"];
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
      const groups = await TeacherController.getProjectGroups(user, sectionId);
      const { limit, offset } = parsedPage.data;
      const paged = groups.slice(offset, offset + limit);
      return res.status(200).json({
        success: true,
        data: paged,
        pagination: {
          limit,
          offset,
          total: groups.length,
          hasMore: offset + paged.length < groups.length,
        },
      });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to load project groups");
    }
  }

  async getGroupRequests(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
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
      const rawSectionId = req.query?.["sectionId"];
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
      assertCan(user, "read:group", "projectGroup", {
        institutionId: user.institutionId,
        sectionId,
      });
      const requests = await db.getGroupRequests(user, sectionId);
      const { limit, offset } = parsedPage.data;
      const paged = requests.slice(offset, offset + limit);
      return res.status(200).json({
        success: true,
        data: paged,
        pagination: {
          limit,
          offset,
          total: requests.length,
          hasMore: offset + paged.length < requests.length,
        },
      });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to load group requests");
    }
  }

  async reviewGroupProposal(
    req: ControllerRequest<{ status: "Approved" | "Rejected"; feedback?: string }>,
    res: ControllerResponse,
  ) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedRequestId = GroupRequestIdSchema.safeParse(req.params?.["requestId"]);
      if (!parsedRequestId.success) {
        return res.status(400).json({
          success: false,
          error: parsedRequestId.error.issues[0]?.message || "Invalid group request ID format",
        });
      }
      const requestId = parsedRequestId.data;
      const parsed = ReviewGroupProposalSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: parsed.error.issues[0]?.message || "Invalid review payload",
        });
      }
      assertCan(user, "review:proposal", "groupRequest", { institutionId: user.institutionId });
      const updated = await db.reviewGroupRequest(
        requestId,
        parsed.data.status,
        parsed.data.feedback,
        user,
      );
      return res.status(200).json({ success: true, data: updated });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to review group proposal");
    }
  }

  async exportCSV(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedSectionId = SectionIdSchema.safeParse(req.params?.["sectionId"]);
      if (!parsedSectionId.success) {
        return res.status(400).json({
          success: false,
          error: parsedSectionId.error.issues[0]?.message || "Invalid section ID format",
        });
      }
      const sectionId = parsedSectionId.data;
      assertCan(user, "read:marks", "marks", { institutionId: user.institutionId, sectionId });
      const csv = await generateSectionMarksCSV(sectionId, user);
      return res.status(200).json({ success: true, data: csv });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to export CSV");
    }
  }

  async importCSV(req: ControllerRequest<{ csvContent: string }>, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedSectionId = SectionIdSchema.safeParse(req.params?.["sectionId"]);
      if (!parsedSectionId.success) {
        return res.status(400).json({
          success: false,
          error: parsedSectionId.error.issues[0]?.message || "Invalid section ID format",
        });
      }
      const sectionId = parsedSectionId.data;
      const parsed = ImportCsvSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: parsed.error.issues[0]?.message || "CSV content is required",
        });
      }
      assertCan(user, "create:student", "student", {
        institutionId: user.institutionId,
        sectionId,
      });
      const result = await parseAndImportCSV(parsed.data.csvContent, sectionId, user);
      return res.status(200).json({ success: true, data: result });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to import CSV");
    }
  }

  async getRegisteredStudents(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      assertCan(user, "create:student", "student", { institutionId: user.institutionId });

      const rows = await sql<
        Array<{
          id: string;
          name: string;
          email: string;
          roll_number: string | null;
          section_id: string | null;
          email_verified_at: string | null;
          created_at: string;
          enrolled_section_ids: string[] | null;
        }>
      >`
        SELECT
          u.id,
          u.name,
          u.email,
          u.roll_number,
          u.section_id,
          u.email_verified_at,
          u.created_at,
          COALESCE(
            ARRAY_AGG(s.section_id) FILTER (WHERE s.id IS NOT NULL AND s.deleted_at IS NULL),
            '{}'
          ) AS enrolled_section_ids
        FROM public.users u
        LEFT JOIN public.students s
          ON (s.user_id = u.id OR LOWER(s.email) = LOWER(u.email))
          AND s.institution_id = u.institution_id
        WHERE u.institution_id = ${user.institutionId}
          AND u.role = 'student'
          AND u.deleted_at IS NULL
        GROUP BY u.id
        ORDER BY u.created_at DESC
        LIMIT 100
      `;

      return res.status(200).json({
        success: true,
        data: rows.map((r) => ({
          id: r.id,
          name: r.name,
          email: r.email,
          rollNumber: r.roll_number || "",
          requestedSectionId: r.section_id || "",
          emailVerified: Boolean(r.email_verified_at),
          enrolledSectionIds: r.enrolled_section_ids || [],
          createdAt: r.created_at,
        })),
      });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to load registered students");
    }
  }

  async enrollRegisteredStudent(
    req: ControllerRequest<{ userId: string; rollNumber?: string }>,
    res: ControllerResponse,
  ) {
    try {
      const user = req.user as User;
      if (!user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedSectionId = SectionIdSchema.safeParse(req.params?.["sectionId"]);
      if (!parsedSectionId.success) {
        return res.status(400).json({
          success: false,
          error: parsedSectionId.error.issues[0]?.message || "Invalid section ID format",
        });
      }
      const sectionId = parsedSectionId.data;
      const parsed = z
        .object({
          userId: z.string().trim().min(1),
          rollNumber: z.string().trim().max(40).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        return res
          .status(400)
          .json({ success: false, error: "Section ID and student userId are required" });
      }

      assertCan(user, "create:student", "student", {
        institutionId: user.institutionId,
        sectionId,
      });

      const [stuUser] = await sql<
        Array<{
          id: string;
          name: string;
          email: string;
          roll_number: string | null;
          email_verified_at: string | Date | null;
        }>
      >`
        SELECT id, name, email, roll_number, email_verified_at
        FROM public.users
        WHERE id = ${parsed.data.userId}
          AND institution_id = ${user.institutionId}
          AND role = 'student'
          AND deleted_at IS NULL
        LIMIT 1
      `;
      if (!stuUser) {
        return res
          .status(404)
          .json({ success: false, error: "Registered student account not found" });
      }

      const rollNumber =
        parsed.data.rollNumber || stuUser.roll_number || stuUser.id.slice(0, 8).toUpperCase();

      const student = await db.addStudent(
        {
          name: stuUser.name,
          email: stuUser.email,
          rollNumber,
          sectionId,
        },
        user,
      );

      // Immediately link user_id if the student's email is already verified
      if (stuUser.email_verified_at) {
        await sql`
          UPDATE public.students
          SET user_id = ${stuUser.id}, updated_at = NOW()
          WHERE id = ${student.id}
            AND institution_id = ${user.institutionId}
            AND user_id IS NULL
            AND deleted_at IS NULL
        `;
        student.userId = stuUser.id;
      }

      return res.status(201).json({ success: true, data: student });
    } catch (err: unknown) {
      return sendControllerError(res, err, "Failed to enroll registered student");
    }
  }
}

export const teacherController = new TeacherController();

import {
  AuthorizationError,
  LabDocumentIdSchema,
  TeamApplicationIdSchema,
  TeamMemberIdSchema,
  TeamPostIdSchema,
  WorkspaceProjectIdSchema,
  WorkspaceResourceIdSchema,
} from "@handover/shared";
import { WorkspaceService } from "./workspace.service";
import { logger } from "../../config/logger";
import type { ControllerRequest, ControllerResponse } from "../auth/auth.controller";

export class WorkspaceController {
  private handleError(err: unknown, res: ControllerResponse, fallback: string) {
    if (err instanceof AuthorizationError) {
      return res.status(err.status).json({ success: false, error: err.message });
    }
    if (err instanceof Error && err.name === "ZodError") {
      return res.status(400).json({ success: false, error: "Invalid request input." });
    }
    const pgCode = (err as { code?: string })?.code;
    if (pgCode === "42P01") {
      logger.error(fallback, err instanceof Error ? err : new Error(String(err)));
      return res.status(503).json({
        success: false,
        error: "Academic Workspace tables are not migrated yet. Run npm run db:migrate.",
      });
    }
    const statusCode =
      err instanceof Error &&
      typeof (err as Error & { statusCode?: number }).statusCode === "number"
        ? (err as Error & { statusCode?: number }).statusCode!
        : 500;
    if (statusCode !== 500 && err instanceof Error) {
      return res.status(statusCode).json({ success: false, error: err.message });
    }
    logger.error(fallback, err instanceof Error ? err : new Error(String(err)));
    return res.status(500).json({ success: false, error: fallback });
  }

  // --- STUDY NOTES VAULT ---
  async listResources(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const q = (req.query || {}) as Record<string, string | undefined>;
      const data = await WorkspaceService.listResources(req.user, {
        search: q.search,
        category: q.category,
        subject: q.subject,
        visibility: q.visibility,
        sort: q.sort === "oldest" ? "oldest" : "newest",
      });
      return res.status(200).json({ success: true, data });
    } catch (err) {
      return this.handleError(err, res, "Failed to load study resources");
    }
  }

  async createResource(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const data = await WorkspaceService.createResource(req.user, req.body);
      return res.status(201).json({ success: true, data });
    } catch (err) {
      return this.handleError(err, res, "Failed to create study resource");
    }
  }

  async updateResource(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedId = WorkspaceResourceIdSchema.safeParse(req.params?.id);
      if (!parsedId.success) {
        return res.status(400).json({ success: false, error: "Invalid workspace resource ID" });
      }
      const data = await WorkspaceService.updateResource(req.user, parsedId.data, req.body);
      if (!data) return res.status(404).json({ success: false, error: "Resource not found" });
      return res.status(200).json({ success: true, data });
    } catch (err) {
      return this.handleError(err, res, "Failed to update study resource");
    }
  }

  async deleteResource(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedId = WorkspaceResourceIdSchema.safeParse(req.params?.id);
      if (!parsedId.success) {
        return res.status(400).json({ success: false, error: "Invalid workspace resource ID" });
      }
      const deleted = await WorkspaceService.deleteResource(req.user, parsedId.data);
      if (!deleted) return res.status(404).json({ success: false, error: "Resource not found" });
      return res.status(200).json({ success: true });
    } catch (err) {
      return this.handleError(err, res, "Failed to delete study resource");
    }
  }

  async downloadResourceAttachment(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedId = WorkspaceResourceIdSchema.safeParse(req.params?.id);
      if (!parsedId.success) {
        return res.status(400).json({ success: false, error: "Invalid workspace resource ID" });
      }
      const file = await WorkspaceService.getResourceAttachment(req.user, parsedId.data);
      if (!file) return res.status(404).json({ success: false, error: "Attachment not found" });
      res.setHeader?.("Content-Type", file.mimeType);
      res.setHeader?.("Content-Disposition", `attachment; filename="${file.filename}"`);
      res.setHeader?.("X-Content-Type-Options", "nosniff");
      return (res.status(200) as ControllerResponse & { send?: (body: Buffer) => unknown }).send?.(
        file.buffer,
      );
    } catch (err) {
      return this.handleError(err, res, "Failed to download attachment");
    }
  }

  // --- PROJECTS SHOWCASE ---
  async listProjects(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const q = (req.query || {}) as Record<string, string | undefined>;
      const data = await WorkspaceService.listProjects(req.user, {
        search: q.search,
        subject: q.subject,
        technology: q.technology,
        category: q.category,
      });
      return res.status(200).json({ success: true, data });
    } catch (err) {
      return this.handleError(err, res, "Failed to load projects");
    }
  }

  async createProject(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const data = await WorkspaceService.createProject(req.user, req.body);
      return res.status(201).json({ success: true, data });
    } catch (err) {
      return this.handleError(err, res, "Failed to create project");
    }
  }

  async updateProject(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedId = WorkspaceProjectIdSchema.safeParse(req.params?.id);
      if (!parsedId.success) {
        return res.status(400).json({ success: false, error: "Invalid workspace project ID" });
      }
      const data = await WorkspaceService.updateProject(req.user, parsedId.data, req.body);
      if (!data) return res.status(404).json({ success: false, error: "Project not found" });
      return res.status(200).json({ success: true, data });
    } catch (err) {
      return this.handleError(err, res, "Failed to update project");
    }
  }

  async deleteProject(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedId = WorkspaceProjectIdSchema.safeParse(req.params?.id);
      if (!parsedId.success) {
        return res.status(400).json({ success: false, error: "Invalid workspace project ID" });
      }
      const deleted = await WorkspaceService.deleteProject(req.user, parsedId.data);
      if (!deleted) return res.status(404).json({ success: false, error: "Project not found" });
      return res.status(200).json({ success: true });
    } catch (err) {
      return this.handleError(err, res, "Failed to delete project");
    }
  }

  async downloadProjectAttachment(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedId = WorkspaceProjectIdSchema.safeParse(req.params?.id);
      if (!parsedId.success) {
        return res.status(400).json({ success: false, error: "Invalid workspace project ID" });
      }
      const file = await WorkspaceService.getProjectAttachment(req.user, parsedId.data);
      if (!file) return res.status(404).json({ success: false, error: "Attachment not found" });
      res.setHeader?.("Content-Type", file.mimeType);
      res.setHeader?.("Content-Disposition", `attachment; filename="${file.filename}"`);
      res.setHeader?.("X-Content-Type-Options", "nosniff");
      return (res.status(200) as ControllerResponse & { send?: (body: Buffer) => unknown }).send?.(
        file.buffer,
      );
    } catch (err) {
      return this.handleError(err, res, "Failed to download project attachment");
    }
  }

  // --- LAB REPOSITORY ---
  async listLabDocuments(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const q = (req.query || {}) as Record<string, string | undefined>;
      const data = await WorkspaceService.listLabDocuments(req.user, {
        search: q.search,
        category: q.category,
        subject: q.subject,
        sort: q.sort === "oldest" ? "oldest" : "newest",
      });
      return res.status(200).json({ success: true, data });
    } catch (err) {
      return this.handleError(err, res, "Failed to load lab repository documents");
    }
  }

  async createLabDocument(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const data = await WorkspaceService.createLabDocument(req.user, req.body);
      return res.status(201).json({ success: true, data });
    } catch (err) {
      return this.handleError(err, res, "Failed to upload lab document");
    }
  }

  async deleteLabDocument(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedId = LabDocumentIdSchema.safeParse(req.params?.id);
      if (!parsedId.success) {
        return res.status(400).json({ success: false, error: "Invalid lab document ID" });
      }
      const deleted = await WorkspaceService.deleteLabDocument(req.user, parsedId.data);
      if (!deleted) return res.status(404).json({ success: false, error: "Document not found" });
      return res.status(200).json({ success: true });
    } catch (err) {
      return this.handleError(err, res, "Failed to delete lab document");
    }
  }

  async downloadLabDocument(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedId = LabDocumentIdSchema.safeParse(req.params?.id);
      if (!parsedId.success) {
        return res.status(400).json({ success: false, error: "Invalid lab document ID" });
      }
      const file = await WorkspaceService.getLabDocumentFile(req.user, parsedId.data);
      if (!file) return res.status(404).json({ success: false, error: "Document not found" });
      res.setHeader?.("Content-Type", file.mimeType);
      res.setHeader?.("Content-Disposition", `attachment; filename="${file.filename}"`);
      res.setHeader?.("X-Content-Type-Options", "nosniff");
      return (res.status(200) as ControllerResponse & { send?: (body: Buffer) => unknown }).send?.(
        file.buffer,
      );
    } catch (err) {
      return this.handleError(err, res, "Failed to download lab document");
    }
  }

  // --- TEAM FINDER ---
  async listTeamPosts(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const q = (req.query || {}) as Record<string, string | undefined>;
      const data = await WorkspaceService.listTeamPosts(req.user, {
        search: q.search,
        subject: q.subject,
        status: q.status,
      });
      return res.status(200).json({ success: true, data });
    } catch (err) {
      return this.handleError(err, res, "Failed to load team opportunities");
    }
  }

  async createTeamPost(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const data = await WorkspaceService.createTeamPost(req.user, req.body);
      return res.status(201).json({ success: true, data });
    } catch (err) {
      return this.handleError(err, res, "Failed to create team opportunity");
    }
  }

  async updateTeamPost(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedId = TeamPostIdSchema.safeParse(req.params?.id);
      if (!parsedId.success) {
        return res.status(400).json({ success: false, error: "Invalid team post ID" });
      }
      const data = await WorkspaceService.updateTeamPost(req.user, parsedId.data, req.body);
      if (!data)
        return res.status(404).json({ success: false, error: "Team opportunity not found" });
      return res.status(200).json({ success: true, data });
    } catch (err) {
      return this.handleError(err, res, "Failed to update team opportunity");
    }
  }

  async deleteTeamPost(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedId = TeamPostIdSchema.safeParse(req.params?.id);
      if (!parsedId.success) {
        return res.status(400).json({ success: false, error: "Invalid team post ID" });
      }
      const deleted = await WorkspaceService.deleteTeamPost(req.user, parsedId.data);
      if (!deleted) {
        return res.status(404).json({ success: false, error: "Team opportunity not found" });
      }
      return res.status(200).json({ success: true });
    } catch (err) {
      return this.handleError(err, res, "Failed to delete team opportunity");
    }
  }

  async applyToTeam(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedId = TeamPostIdSchema.safeParse(req.params?.id);
      if (!parsedId.success) {
        return res.status(400).json({ success: false, error: "Invalid team post ID" });
      }
      const data = await WorkspaceService.applyToTeam(req.user, parsedId.data, req.body);
      return res.status(201).json({ success: true, data });
    } catch (err) {
      return this.handleError(err, res, "Failed to submit team application");
    }
  }

  async listMyApplications(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const data = await WorkspaceService.listMyApplications(req.user);
      return res.status(200).json({ success: true, data });
    } catch (err) {
      return this.handleError(err, res, "Failed to load your applications");
    }
  }

  async withdrawApplication(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedId = TeamApplicationIdSchema.safeParse(req.params?.id);
      if (!parsedId.success) {
        return res.status(400).json({ success: false, error: "Invalid team application ID" });
      }
      const ok = await WorkspaceService.withdrawApplication(req.user, parsedId.data);
      if (!ok) return res.status(404).json({ success: false, error: "Application not found" });
      return res.status(200).json({ success: true });
    } catch (err) {
      return this.handleError(err, res, "Failed to withdraw application");
    }
  }

  async listTeamApplications(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedId = TeamPostIdSchema.safeParse(req.params?.id);
      if (!parsedId.success) {
        return res.status(400).json({ success: false, error: "Invalid team post ID" });
      }
      const data = await WorkspaceService.listTeamApplications(req.user, parsedId.data);
      return res.status(200).json({ success: true, data });
    } catch (err) {
      return this.handleError(err, res, "Failed to load team applications");
    }
  }

  async reviewApplication(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedId = TeamApplicationIdSchema.safeParse(req.params?.id);
      if (!parsedId.success) {
        return res.status(400).json({ success: false, error: "Invalid team application ID" });
      }
      const data = await WorkspaceService.reviewApplication(req.user, parsedId.data, req.body);
      return res.status(200).json({ success: true, data });
    } catch (err) {
      return this.handleError(err, res, "Failed to review team application");
    }
  }

  async removeTeamMember(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const parsedPostId = TeamPostIdSchema.safeParse(req.params?.id);
      const parsedMemberId = TeamMemberIdSchema.safeParse(req.params?.memberId);
      if (!parsedPostId.success || !parsedMemberId.success) {
        return res.status(400).json({ success: false, error: "Invalid team or member ID" });
      }
      const ok = await WorkspaceService.removeTeamMember(
        req.user,
        parsedPostId.data,
        parsedMemberId.data,
      );
      if (!ok) return res.status(404).json({ success: false, error: "Team member not found" });
      return res.status(200).json({ success: true });
    } catch (err) {
      return this.handleError(err, res, "Failed to remove team member");
    }
  }
}

export const workspaceController = new WorkspaceController();

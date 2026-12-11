import { SubjectScannerService } from "../services/subjectScannerService";
import { logger } from "../services/logger";
import type { User } from "../models/types";

interface ControllerRequest {
  user?: User;
  params?: Record<string, string | undefined>;
  body?: unknown;
}

interface ControllerResponse {
  status(code: number): ControllerResponse;
  json(data: unknown): void;
}

export class SubjectScannerController {
  private handleError(err: unknown, res: ControllerResponse, fallback: string) {
    if (err instanceof Error && err.name === "ZodError") {
      return res.status(400).json({ success: false, error: "Invalid scanner request payload" });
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

  async listSubjects(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const data = await SubjectScannerService.listSubjects(req.user);
      return res.status(200).json({ success: true, data });
    } catch (err) {
      return this.handleError(err, res, "Failed to load subjects");
    }
  }

  async createSubject(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const data = await SubjectScannerService.createSubject(req.user, req.body);
      return res.status(201).json({ success: true, data });
    } catch (err) {
      return this.handleError(err, res, "Failed to create subject workspace");
    }
  }

  async listDocuments(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const subjectId = req.params?.["subjectId"] || "";
      if (!subjectId) return res.status(400).json({ success: false, error: "Subject ID required" });
      const data = await SubjectScannerService.listDocuments(req.user, subjectId);
      if (data === null) {
        return res.status(404).json({ success: false, error: "Subject workspace not found" });
      }
      return res.status(200).json({ success: true, data });
    } catch (err) {
      return this.handleError(err, res, "Failed to load subject documents");
    }
  }

  async scanDocument(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const subjectId = req.params?.["subjectId"] || "";
      if (!subjectId) return res.status(400).json({ success: false, error: "Subject ID required" });
      const data = await SubjectScannerService.scanDocument(req.user, subjectId, req.body);
      if (data === null) {
        return res.status(404).json({ success: false, error: "Subject workspace not found" });
      }
      return res.status(201).json({ success: true, data });
    } catch (err) {
      return this.handleError(err, res, "Failed to scan document");
    }
  }
}

export const subjectScannerController = new SubjectScannerController();

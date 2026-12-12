import { SubjectScannerService } from "./subjectScanner.service";
import { handleControllerError } from "../../middleware/error.middleware";
import type { ControllerRequest, ControllerResponse } from "../auth/auth.controller";

export class SubjectScannerController {
  async listSubjects(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const data = await SubjectScannerService.listSubjects(req.user);
      return res.status(200).json({ success: true, data });
    } catch (err) {
      return handleControllerError(err, res, "Failed to load subjects");
    }
  }

  async createSubject(req: ControllerRequest, res: ControllerResponse) {
    try {
      if (!req.user) return res.status(401).json({ success: false, error: "Unauthorized" });
      const data = await SubjectScannerService.createSubject(req.user, req.body);
      return res.status(201).json({ success: true, data });
    } catch (err) {
      return handleControllerError(err, res, "Failed to create subject workspace");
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
      return handleControllerError(err, res, "Failed to load subject documents");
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
      return handleControllerError(err, res, "Failed to scan document");
    }
  }
}

export const subjectScannerController = new SubjectScannerController();

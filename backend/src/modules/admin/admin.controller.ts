import { AuditLogQuerySchema } from "@handover/shared";
import { AdminService } from "./admin.service";
import { AuditLogService } from "../security/auditLog.service";
import { handleControllerError } from "../../middleware/error.middleware";
import type { ControllerRequest, ControllerResponse } from "../auth/auth.controller";

export class AdminController {
  async listFaculty(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user;
      if (!user) {
        return res.status(401).json({ success: false, error: "Authentication required" });
      }
      const faculty = await AdminService.listFaculty(user);
      return res.status(200).json({ success: true, data: faculty });
    } catch (err) {
      return handleControllerError(err, res, "Failed to load faculty accounts");
    }
  }

  async provisionFaculty(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user;
      if (!user) {
        return res.status(401).json({ success: false, error: "Authentication required" });
      }
      const created = await AdminService.provisionFaculty(user, req.body);
      void AuditLogService.record({
        institutionId: user.institutionId,
        actorUserId: user.id,
        actorRole: user.role,
        action: "admin.faculty.provisioned",
        resourceType: "user",
        resourceId: created.id,
        outcome: "SUCCESS",
        ipAddress: req.ip || null,
        metadata: { provisionedRole: created.role, email: created.email },
      });
      return res.status(201).json({ success: true, data: created });
    } catch (err) {
      return handleControllerError(err, res, "Failed to register faculty account");
    }
  }

  async listAuditLogs(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user;
      if (!user) {
        return res.status(401).json({ success: false, error: "Authentication required" });
      }
      const rawQuery = req.query || {};
      const parsedQuery = AuditLogQuerySchema.safeParse({
        limit: rawQuery["limit"] ?? 50,
        offset: rawQuery["offset"] ?? 0,
        action:
          typeof rawQuery["action"] === "string" && rawQuery["action"].trim()
            ? rawQuery["action"]
            : undefined,
      });
      if (!parsedQuery.success) {
        return res.status(400).json({
          success: false,
          error: parsedQuery.error.issues[0]?.message || "Invalid audit log query parameters",
        });
      }
      const logs = await AuditLogService.listForInstitution(user, {
        limit: parsedQuery.data.limit,
        offset: parsedQuery.data.offset,
        action: parsedQuery.data.action,
      });
      return res.status(200).json({ success: true, data: logs });
    } catch (err) {
      return handleControllerError(err, res, "Failed to load security audit logs");
    }
  }
}

export const adminController = new AdminController();

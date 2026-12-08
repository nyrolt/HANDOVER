import { AuthorizationError } from "../services/permissions";
import { AdminService } from "../services/adminService";
import { logger } from "../services/logger";
import type { User } from "../models/types";

interface ControllerRequest {
  user?: User;
  body?: unknown;
}

interface ControllerResponse {
  status(code: number): ControllerResponse;
  json(data: unknown): void;
}

export class AdminController {
  private handleError(err: unknown, res: ControllerResponse, fallback: string) {
    if (err instanceof AuthorizationError) {
      return res.status(err.status).json({ success: false, error: err.message });
    }
    if (err instanceof Error && err.name === "ZodError") {
      return res.status(400).json({ success: false, error: "Invalid faculty details" });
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

  async listFaculty(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user;
      if (!user) {
        return res.status(401).json({ success: false, error: "Authentication required" });
      }
      const faculty = await AdminService.listFaculty(user);
      return res.status(200).json({ success: true, data: faculty });
    } catch (err) {
      return this.handleError(err, res, "Failed to load faculty accounts");
    }
  }

  async provisionFaculty(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user;
      if (!user) {
        return res.status(401).json({ success: false, error: "Authentication required" });
      }
      const created = await AdminService.provisionFaculty(user, req.body);
      return res.status(201).json({ success: true, data: created });
    } catch (err) {
      return this.handleError(err, res, "Failed to register faculty account");
    }
  }
}

export const adminController = new AdminController();

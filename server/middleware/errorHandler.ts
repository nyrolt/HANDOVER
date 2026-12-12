import crypto from "node:crypto";
import { ControllerResponse } from "../../backend/controllers/authController";
import { logger } from "../../backend/services/logger";

interface CustomError {
  status?: number;
  statusCode?: number;
  type?: string;
  message?: string;
  stack?: string;
}

export function errorHandler(err: unknown, _req: unknown, res: ControllerResponse) {
  const errorId = `err_${crypto.randomUUID().slice(0, 8)}`;
  const errorObj = err instanceof Error ? err : new Error(String(err));
  const customErr = err as CustomError;

  // Handle Express JSON body-parser errors cleanly
  if (customErr?.type === "entity.too.large") {
    return res.status(413).json({
      success: false,
      error: "Request payload exceeds maximum allowed size",
    });
  }
  if (customErr?.type === "entity.parse.failed") {
    return res.status(400).json({
      success: false,
      error: "Malformed JSON request payload",
    });
  }

  const rawStatus = customErr?.status || customErr?.statusCode || 500;
  const statusCode = rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 500;

  if (statusCode >= 500) {
    logger.error("Unhandled Server Error", errorObj, { requestId: errorId });
    return res.status(500).json({
      success: false,
      error: `Internal Server Error (ref: ${errorId})`,
    });
  }

  logger.warn("Handled Client Error", {
    requestId: errorId,
    statusCode,
    message: errorObj.message,
  });
  return res.status(statusCode).json({
    success: false,
    error: customErr?.message || "Request failed",
  });
}

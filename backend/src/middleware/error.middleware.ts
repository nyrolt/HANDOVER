import crypto from "node:crypto";
import { AuthorizationError } from "@handover/shared";
import { ControllerResponse } from "../modules/auth/auth.controller";
import { logger } from "../config/logger";

interface CustomError {
  status?: number;
  statusCode?: number;
  type?: string;
  name?: string;
  message?: string;
  issues?: Array<{ message?: string }>;
  stack?: string;
}

/**
 * Shared controller error handler consolidating AuthorizationError, ZodError,
 * custom statusCode errors, and safe 500 masking across all backend controllers.
 */
export function handleControllerError(
  err: unknown,
  res: ControllerResponse,
  fallbackMessage = "Internal server error",
) {
  if (err instanceof AuthorizationError) {
    return res.status(err.status).json({ success: false, error: err.message });
  }

  const customErr = err as CustomError;
  if (customErr?.name === "ZodError") {
    const firstMsg = customErr.issues?.[0]?.message || "Invalid request payload";
    return res.status(400).json({ success: false, error: firstMsg });
  }

  const rawStatus = customErr?.statusCode ?? customErr?.status;
  if (typeof rawStatus === "number" && rawStatus >= 400 && rawStatus < 500) {
    return res.status(rawStatus).json({
      success: false,
      error: customErr.message || "Invalid request",
    });
  }

  logger.error(fallbackMessage, err instanceof Error ? err : new Error(String(err)));
  return res.status(500).json({ success: false, error: fallbackMessage });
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

import type { Request, Response, NextFunction } from "express";
import { extractFirewallIp, logFirewallBlock } from "./firewall-audit";

/**
 * Stage 4 Guard — Payload Hygiene (Prototype Pollution, Null Bytes & JSON Nesting Depth)
 *
 * - Rejects prototype-pollution keys (`__proto__`, `constructor`, `prototype`) in JSON bodies/queries.
 * - Rejects raw null bytes (`\0`) or encoded null bytes (`%00`) in URLs, query params, and JSON strings.
 * - Rejects JSON structures nested deeper than `MAX_PAYLOAD_NESTING_DEPTH` (12) or wider than 500 keys.
 * - Explicitly exempts `multipart/form-data` bodies and base64 binary upload fields so legitimate
 *   code/SQL/PDF/DOCX student submissions never trigger false positives.
 */

export const FORBIDDEN_PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);
export const MAX_PAYLOAD_NESTING_DEPTH = 12;
export const MAX_PAYLOAD_TOTAL_KEYS = 500;
export const EXEMPT_BINARY_UPLOAD_KEYS = new Set([
  "fileBase64",
  "imageBase64",
  "contentBase64",
  "fileData",
]);

const NULL_BYTE_PATTERN = /\0|%00/i;

export interface PayloadHygieneResult {
  valid: boolean;
  rule?:
    | "prototype_pollution"
    | "null_byte_detected"
    | "max_nesting_depth_exceeded"
    | "payload_width_exceeded";
  statusCode?: 400 | 403;
  message?: string;
}

function inspectNode(
  value: unknown,
  counters: { keys: number },
  depth: number,
): PayloadHygieneResult {
  if (depth > MAX_PAYLOAD_NESTING_DEPTH) {
    return {
      valid: false,
      rule: "max_nesting_depth_exceeded",
      statusCode: 400,
      message: "Payload nesting depth limit exceeded",
    };
  }

  if (typeof value === "string") {
    if (value.includes("\0")) {
      return {
        valid: false,
        rule: "null_byte_detected",
        statusCode: 400,
        message: "Malformed payload: null byte rejected",
      };
    }
    return { valid: true };
  }

  if (!value || typeof value !== "object") {
    return { valid: true };
  }

  if (Array.isArray(value)) {
    if (value.length > MAX_PAYLOAD_TOTAL_KEYS) {
      return {
        valid: false,
        rule: "payload_width_exceeded",
        statusCode: 400,
        message: "Payload complexity limit exceeded",
      };
    }
    for (const item of value) {
      const child = inspectNode(item, counters, depth + 1);
      if (!child.valid) return child;
    }
    return { valid: true };
  }

  const record = value as Record<string, unknown>;
  const keys = Object.getOwnPropertyNames(record);
  for (const key of keys) {
    if (FORBIDDEN_PROTO_KEYS.has(key)) {
      return {
        valid: false,
        rule: "prototype_pollution",
        statusCode: 400,
        message: "Malformed payload rejected",
      };
    }
    if (key.includes("\0")) {
      return {
        valid: false,
        rule: "null_byte_detected",
        statusCode: 400,
        message: "Malformed payload: null byte rejected",
      };
    }
    counters.keys += 1;
    if (counters.keys > MAX_PAYLOAD_TOTAL_KEYS) {
      return {
        valid: false,
        rule: "payload_width_exceeded",
        statusCode: 400,
        message: "Payload complexity limit exceeded",
      };
    }
    if (EXEMPT_BINARY_UPLOAD_KEYS.has(key)) {
      continue;
    }
    const child = inspectNode(record[key], counters, depth + 1);
    if (!child.valid) return child;
  }

  return { valid: true };
}

export function validatePayloadHygiene(value: unknown): PayloadHygieneResult {
  return inspectNode(value, { keys: 0 }, 0);
}

export function payloadHygieneGuard(req: Request, res: Response, next: NextFunction): void {
  const method = (req.method || "GET").toUpperCase();
  const pathStr = req.path || req.originalUrl || "/";
  const ip = extractFirewallIp(req);

  // 1. Check URL / raw query for null bytes (applies to all content types)
  const rawUrl = req.originalUrl || req.url || "";
  if (NULL_BYTE_PATTERN.test(rawUrl)) {
    logFirewallBlock({
      stage: "stage4-app-firewall",
      rule: "null_byte_detected",
      method,
      path: pathStr,
      ip,
      statusCode: 400,
    });
    res.status(400).json({ success: false, error: "Malformed request: null byte rejected" });
    return;
  }

  // 2. Check parsed query parameters for prototype pollution / null bytes
  if (req.query && typeof req.query === "object") {
    const queryCheck = validatePayloadHygiene(req.query);
    if (!queryCheck.valid) {
      logFirewallBlock({
        stage: "stage4-app-firewall",
        rule: queryCheck.rule || "payload_hygiene_violation",
        method,
        path: pathStr,
        ip,
        statusCode: queryCheck.statusCode || 400,
      });
      res
        .status(queryCheck.statusCode || 400)
        .json({ success: false, error: queryCheck.message || "Malformed query rejected" });
      return;
    }
  }

  // 3. Preserve legitimate multipart/form-data file uploads (code/SQL/PDF/DOCX files) without false positives
  const rawContentType = req.headers?.["content-type"];
  const contentType = (
    Array.isArray(rawContentType) ? rawContentType[0] || "" : rawContentType || ""
  ).toLowerCase();
  if (contentType.startsWith("multipart/form-data")) {
    return next();
  }

  // 4. Inspect parsed JSON/form body
  if (req.body && typeof req.body === "object") {
    const bodyCheck = validatePayloadHygiene(req.body);
    if (!bodyCheck.valid) {
      logFirewallBlock({
        stage: "stage4-app-firewall",
        rule: bodyCheck.rule || "payload_hygiene_violation",
        method,
        path: pathStr,
        ip,
        statusCode: bodyCheck.statusCode || 400,
      });
      res
        .status(bodyCheck.statusCode || 400)
        .json({ success: false, error: bodyCheck.message || "Malformed payload rejected" });
      return;
    }
  }

  return next();
}

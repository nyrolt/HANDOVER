import type { RequestHandler } from "express";
import { contentTypeGuard } from "./content-type.guard";
import { payloadHygieneGuard } from "./payload-hygiene.guard";
import { postParseFirewall } from "../firewall/index";

/**
 * STAGE 4 — EXPRESS APPLICATION FIREWALL CHAIN
 *
 * Mounted in `backend/src/app.ts` immediately after Express body parsers (`express.json` / `express.urlencoded`):
 * 1. `contentTypeGuard`: Enforces allowed write Content-Types (`application/json`, `multipart/form-data`,
 *    `application/x-www-form-urlencoded`) and rejects unsupported write media types with `415`.
 * 2. `payloadHygieneGuard`: Blocks prototype pollution (`__proto__`, `constructor`, `prototype`),
 *    null bytes (`\0`/`%00`), and JSON nesting deeper than 12 levels while exempting legitimate multipart uploads.
 * 3. `postParseFirewall`: Enforces Stage 3 recursive JSON body WAF (with binary upload exemptions)
 *    and attaches Stage 5 outbound response DLP (`sanitizeEgressPayload`).
 */
export const stage4AppFirewall: RequestHandler[] = [
  contentTypeGuard,
  payloadHygieneGuard,
  postParseFirewall,
];

export { ALLOWED_WRITE_CONTENT_TYPES, contentTypeGuard } from "./content-type.guard";
export {
  FORBIDDEN_PROTO_KEYS,
  MAX_PAYLOAD_NESTING_DEPTH,
  MAX_PAYLOAD_TOTAL_KEYS,
  EXEMPT_BINARY_UPLOAD_KEYS,
  validatePayloadHygiene,
  payloadHygieneGuard,
  type PayloadHygieneResult,
} from "./payload-hygiene.guard";
export { logFirewallBlock, extractFirewallIp, type FirewallBlockEvent } from "./firewall-audit";

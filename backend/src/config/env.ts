import fs from "node:fs";
import dotenv from "dotenv";
import { ROOT_ENV_PATH } from "./paths";

if (fs.existsSync(ROOT_ENV_PATH)) {
  dotenv.config({ path: ROOT_ENV_PATH });
}

function parseAllowedOrigins(): string[] {
  const raw = process.env["ALLOWED_ORIGINS"] || process.env["VITE_APP_URL"] || "";
  const parsed = raw
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);

  if (parsed.length > 0) {
    if (process.env["NODE_ENV"] !== "production") {
      const expanded = new Set(parsed);
      for (const origin of parsed) {
        if (origin.includes("://localhost")) {
          expanded.add(origin.replace("://localhost", "://127.0.0.1"));
        } else if (origin.includes("://127.0.0.1")) {
          expanded.add(origin.replace("://127.0.0.1", "://localhost"));
        }
      }
      return Array.from(expanded);
    }
    return Array.from(new Set(parsed));
  }

  if (process.env["NODE_ENV"] === "production") {
    return [];
  }

  return ["http://localhost:5173", "http://127.0.0.1:5173"];
}

export const serverConfig = {
  port: parseInt(process.env["PORT"] || "5000", 10),
  host: process.env["HOST"] || (process.env["NODE_ENV"] === "production" ? "0.0.0.0" : "127.0.0.1"),
  nodeEnv: process.env["NODE_ENV"] || "development",
  isProduction: process.env["NODE_ENV"] === "production",
  trustProxyHops: Math.max(0, parseInt(process.env["TRUST_PROXY_HOPS"] || "1", 10) || 0),
  corsOrigins: parseAllowedOrigins(),
  cookie: {
    domain: process.env["COOKIE_DOMAIN"]?.trim() || undefined,
    secure:
      process.env["COOKIE_SECURE"] !== undefined
        ? process.env["COOKIE_SECURE"] === "true"
        : process.env["NODE_ENV"] === "production",
    sameSite:
      (process.env["COOKIE_SAMESITE"]?.toLowerCase() as "lax" | "strict" | "none" | undefined) ||
      "lax",
  },
  sessionTtlMs: 7 * 24 * 60 * 60 * 1000,
  rateLimits: {
    windowMs: 60 * 1000,
    maxRequests: 120,
  },
  institutionId:
    process.env["DEFAULT_INSTITUTION_ID"] ||
    process.env["VITE_DEFAULT_INSTITUTION_ID"] ||
    "inst-college-1",
  signup: {
    allowedDomains: (process.env["ALLOWED_SIGNUP_DOMAINS"] || "")
      .split(",")
      .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
      .filter(Boolean),
    requireEnrolledRoster: process.env["REQUIRE_ENROLLED_STUDENT_SIGNUP"] === "true",
  },
};

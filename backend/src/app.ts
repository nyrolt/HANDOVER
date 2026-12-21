import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { serverConfig } from "./config/env";
import { sql } from "./config/database";
import { logger } from "./config/logger";
import { runWithRequestContext, sanitizeInboundRequestId } from "./config/requestContext";
import { apiRoutes } from "./routes/index";
import { errorHandler } from "./middleware/error.middleware";
import { assertAllowedEgressUrl, preParseFirewall } from "./middleware/firewall.middleware";
import { stage4AppFirewall } from "./middleware/stage4-app-firewall";

export interface ReadinessResult {
  ready: boolean;
  status: "ready" | "not_ready";
  checks: {
    database: "ok" | "error";
    forensics: "ok" | "degraded";
  };
  timestamp: string;
}

const READINESS_CACHE_TTL_MS = 3000;
let cachedReadiness: { result: ReadinessResult; expiresAt: number } | null = null;

function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "[::1]";
}

export async function checkReadiness(deps?: {
  pingDb?: () => Promise<void>;
  pingForensics?: () => Promise<boolean>;
}): Promise<ReadinessResult> {
  if (!deps && cachedReadiness && Date.now() < cachedReadiness.expiresAt) {
    return cachedReadiness.result;
  }

  const pingDb =
    deps?.pingDb ??
    (async () => {
      await Promise.race([
        sql`SELECT 1`,
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("DB readiness probe timeout")), 2000),
        ),
      ]);
    });

  const pingForensics =
    deps?.pingForensics ??
    (async () => {
      const baseUrl = (process.env["TEACHER_SCAN_URL"] || "http://127.0.0.1:8000").replace(
        /\/+$/,
        "",
      );
      try {
        const parsed = new URL(baseUrl);
        const allowInsecureRemote =
          process.env["NODE_ENV"] !== "production" &&
          process.env["ALLOW_INSECURE_REMOTE_FORENSICS"] === "true";
        if (
          !isLoopbackHost(parsed.hostname) &&
          parsed.protocol !== "https:" &&
          !allowInsecureRemote
        ) {
          return false;
        }
        assertAllowedEgressUrl(baseUrl);

        const res = await fetch(`${baseUrl}/health`, {
          method: "GET",
          redirect: "error",
          signal: AbortSignal.timeout(1000),
        });
        return res.ok;
      } catch {
        return false;
      }
    });

  let dbOk = false;
  try {
    await pingDb();
    dbOk = true;
  } catch (err) {
    logger.warn("Readiness probe: database check failed", {
      reason: err instanceof Error ? err.message : String(err),
    });
  }

  const forensicsOk = await pingForensics().catch(() => false);
  const result: ReadinessResult = {
    ready: dbOk,
    status: dbOk ? "ready" : "not_ready",
    checks: {
      database: dbOk ? "ok" : "error",
      forensics: forensicsOk ? "ok" : "degraded",
    },
    timestamp: new Date().toISOString(),
  };

  if (!deps) {
    cachedReadiness = {
      result,
      expiresAt: Date.now() + READINESS_CACHE_TTL_MS,
    };
  }

  return result;
}

class CorsOriginError extends Error {
  public statusCode = 403;
  public status = 403;

  constructor(origin: string) {
    super(`CORS origin denied: ${origin}`);
    this.name = "CorsOriginError";
  }
}

export const app = express();
app.set("trust proxy", serverConfig.trustProxyHops);

// Per-request X-Request-Id correlation via AsyncLocalStorage & structured HTTP access log
app.use((req, res, next) => {
  const requestId = sanitizeInboundRequestId(req.headers["x-request-id"]);
  res.setHeader("X-Request-Id", requestId);
  const startNs = process.hrtime.bigint();

  runWithRequestContext({ requestId }, () => {
    res.on("finish", () => {
      if (process.env["NODE_ENV"] === "test") return;
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
      logger.info("HTTP request", {
        requestId,
        method: req.method,
        path: req.path,
        statusCode: res.statusCode,
        durationMs: Math.round(durationMs * 10) / 10,
      });
    });
    next();
  });
});

const allowedRedirectHosts = new Set(
  serverConfig.corsOrigins
    .map((o) => {
      try {
        return new URL(o).host.toLowerCase();
      } catch {
        return "";
      }
    })
    .filter(Boolean),
);

// Production HTTPS redirect (security headers & nonce CSP are emitted once by preParseFirewall)
app.use((req, res, next) => {
  if (
    process.env.NODE_ENV === "production" &&
    req.headers["x-forwarded-proto"] === "http" &&
    req.hostname !== "localhost" &&
    req.hostname !== "127.0.0.1"
  ) {
    const rawHost = String(req.headers.host || "").toLowerCase();
    if (!allowedRedirectHosts.has(rawHost)) {
      return res.status(400).json({ success: false, error: "Invalid Host header" });
    }
    return res.redirect(301, `https://${rawHost}${req.originalUrl}`);
  }
  return next();
});

// Strict CORS allowlist (never falls back to wildcard or permissive dev reflection)
app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no Origin header (non-browser CLI/server calls)
      if (!origin || serverConfig.corsOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new CorsOriginError(origin));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-CSRF-Token", "X-Requested-With"],
  }),
);

// Mount pre-parse firewall right after CORS and BEFORE body parsers
app.use(preParseFirewall);

const defaultJsonParser = express.json({ limit: "1mb" });
const scannerJsonParser = express.json({ limit: "15mb" });
const largeJsonParser = express.json({ limit: "35mb" });
app.disable("x-powered-by");
app.use((req, res, next) => {
  const normalizedApiPath = req.path.replace(/^\/api\/v1(?=\/|$)/, "/api");
  if (
    normalizedApiPath.startsWith("/api/submissions") ||
    normalizedApiPath.startsWith("/api/workspace") ||
    normalizedApiPath.includes("/import") ||
    normalizedApiPath.includes("/upload")
  ) {
    return largeJsonParser(req, res, next);
  }
  if (normalizedApiPath.startsWith("/api/scanner")) {
    return scannerJsonParser(req, res, next);
  }
  return defaultJsonParser(req, res, next);
});
app.use(express.urlencoded({ limit: "1mb", extended: true }));
app.use(stage4AppFirewall);
app.use(cookieParser());
app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

// Health, Liveness & Readiness Probes
app.get("/api/health", (_req, res) => {
  res.status(200).json({
    status: "ok",
    app: "Handover API Server",
    port: serverConfig.port,
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/live", (_req, res) => {
  res.status(200).json({
    status: "alive",
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/ready", async (_req, res) => {
  const readiness = await checkReadiness();
  res.status(readiness.ready ? 200 : 503).json(readiness);
});

// Dynamic mounting of centralized API routes from server/api/routes.ts
apiRoutes.forEach((route) => {
  const method = route.method.toLowerCase() as "get" | "post" | "put" | "delete" | "patch";
  const middlewares = (route.middlewares || []).map(
    (mw) => async (req: express.Request, res: express.Response, next: express.NextFunction) => {
      try {
        await mw(
          req as unknown as Parameters<typeof mw>[0],
          res as unknown as Parameters<typeof mw>[1],
          next as unknown as Parameters<typeof mw>[2],
        );
      } catch (err) {
        next(err);
      }
    },
  );

  app[method](
    route.path,
    ...middlewares,
    async (req: express.Request, res: express.Response, next: express.NextFunction) => {
      try {
        await route.handler(
          req as unknown as Parameters<typeof route.handler>[0],
          res as unknown as Parameters<typeof route.handler>[1],
        );
      } catch (err) {
        next(err);
      }
    },
  );
});

// Centralized error handling
app.use(
  (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    errorHandler(err, _req, res as unknown as Parameters<typeof errorHandler>[2]);
  },
);

export default app;

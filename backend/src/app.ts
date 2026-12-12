import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import zlib from "zlib";
import { serverConfig } from "./config/env";
import { apiRoutes } from "./routes/index";
import { errorHandler } from "./middleware/error.middleware";
import { preParseFirewall, postParseFirewall } from "./middleware/firewall.middleware";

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
const marketplaceJsonParser = express.json({ limit: "8mb" });
const scannerJsonParser = express.json({ limit: "15mb" });
const largeJsonParser = express.json({ limit: "35mb" });
app.disable("x-powered-by");
app.use((req, res, next) => {
  if (
    req.path.startsWith("/api/submissions") ||
    req.path.includes("/import") ||
    req.path.includes("/upload")
  ) {
    return largeJsonParser(req, res, next);
  }
  if (req.path.startsWith("/api/scanner")) {
    return scannerJsonParser(req, res, next);
  }
  if (req.path.startsWith("/api/student/marketplace")) {
    return marketplaceJsonParser(req, res, next);
  }
  return defaultJsonParser(req, res, next);
});
app.use(express.urlencoded({ limit: "1mb", extended: true }));
app.use(postParseFirewall);
app.use((req, res, next) => {
  const acceptEncoding = req.headers["accept-encoding"] || "";
  if (!acceptEncoding.includes("gzip")) {
    return next();
  }
  const origJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    const payload = JSON.stringify(body);
    if (payload.length < 1024) {
      return origJson(body);
    }
    zlib.gzip(Buffer.from(payload, "utf8"), (err, compressed) => {
      if (err || res.headersSent) {
        return origJson(body);
      }
      res.removeHeader("Content-Length");
      res.setHeader("Content-Encoding", "gzip");
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Vary", "Accept-Encoding");
      res.send(compressed);
    });
    return res;
  }) as typeof res.json;
  next();
});
app.use(cookieParser());
app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

// Health Check Endpoint
app.get("/api/health", (_req, res) => {
  res.status(200).json({
    status: "ok",
    app: "Handover API Server",
    port: serverConfig.port,
    timestamp: new Date().toISOString(),
  });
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

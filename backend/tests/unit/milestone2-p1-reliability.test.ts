import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import {
  AuthorizationError,
  can,
  ImportCsvSchema,
  PaginationQuerySchema,
  ReviewSubmissionSchema,
  SubmitAssignmentSchema,
  TriggerBulkVerificationSchema,
  type User,
} from "@handover/shared";
import { app, checkReadiness } from "../../src/app";
import { apiRoutes } from "../../src/routes/index";
import { handleControllerError } from "../../src/middleware/error.middleware";
import { runWithRequestContext, sanitizeInboundRequestId } from "../../src/config/requestContext";
import { setErrorReporter, type ErrorReportEvent } from "../../src/config/errorReporter";
import { logger } from "../../src/config/logger";
import { VerificationQueueService } from "../../src/queues/verification.queue";
import { MAX_LOCAL_BLACKLIST_ENTRIES } from "../../src/modules/security/tokenBlacklist";
import type { ControllerResponse } from "../../src/modules/auth/auth.controller";

describe("Milestone 2 (P1) — Backend Validation, RBAC, Reliability & Observability Unit Tests", () => {
  afterEach(() => {
    setErrorReporter(null);
    VerificationQueueService.resumeAcceptingJobs();
  });

  describe("Track 2: Zod Validation, Uniform RBAC & /api/v1 Body Limits", () => {
    it("enforces shared Zod schemas for pagination, reviews, bulk verification, and CSV import", () => {
      expect(PaginationQuerySchema.safeParse({ limit: "25", offset: "0" }).success).toBe(true);
      expect(PaginationQuerySchema.safeParse({ limit: "101" }).success).toBe(false);
      expect(PaginationQuerySchema.safeParse({ offset: "-1" }).success).toBe(false);

      expect(
        ReviewSubmissionSchema.safeParse({
          status: "Approved",
          reviewNotes: "Good work",
          gradedMarks: 18,
        }).success,
      ).toBe(true);
      expect(
        ReviewSubmissionSchema.safeParse({
          status: "Approved",
          reviewNotes: "x".repeat(2001),
        }).success,
      ).toBe(false);
      expect(
        ReviewSubmissionSchema.safeParse({
          status: "Approved",
          gradedMarks: 25,
        }).success,
      ).toBe(false);

      expect(
        TriggerBulkVerificationSchema.safeParse({
          submissionIds: Array.from({ length: 101 }, (_, i) => `sub_${i}`),
        }).success,
      ).toBe(false);

      expect(SubmitAssignmentSchema.safeParse({ assignmentId: "a1" }).success).toBe(false);
      expect(ImportCsvSchema.safeParse({ csvContent: "" }).success).toBe(false);
      expect(ImportCsvSchema.safeParse({ csvContent: "name,email\nA,a@b.edu" }).success).toBe(true);
    });

    it("enforces institution-scoped scanner permissions via can()", () => {
      const studentA: User = {
        id: "u1",
        institutionId: "inst-a",
        email: "s@a.edu",
        name: "S",
        role: "student",
        createdAt: new Date().toISOString(),
      };
      expect(can(studentA, "read:scanner", "scanner", { institutionId: "inst-a" })).toBe(true);
      expect(can(studentA, "manage:scanner", "scanner", { institutionId: "inst-a" })).toBe(true);
      expect(can(studentA, "read:scanner", "scanner", { institutionId: "inst-b" })).toBe(false);
      expect(can(null, "read:scanner", "scanner", { institutionId: "inst-a" })).toBe(false);
    });

    it("removes CSRF-exempt GET /api/submissions/:id/forensics and retains POST with CSRF", () => {
      const getForensics = apiRoutes.find(
        (r) => r.method === "GET" && r.path === "/api/submissions/:id/forensics",
      );
      const postForensics = apiRoutes.find(
        (r) => r.method === "POST" && r.path === "/api/submissions/:id/forensics",
      );
      expect(getForensics).toBeUndefined();
      expect(postForensics).toBeDefined();
      expect((postForensics?.middlewares || []).length).toBeGreaterThanOrEqual(4);
    });

    it("applies 35MB JSON limit to /api/v1/submissions/preflight-scan (no false 413)", async () => {
      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;

      try {
        // Send a 1.5 MB JSON body (>1 MB default limit, <35 MB upload limit) without auth:
        // must reach authenticate (401), NOT fail at the 1 MB parser (413).
        const payload = JSON.stringify({
          filename: "test.txt",
          fileBase64: "A".repeat(1_500_000),
        });
        const res = await fetch(`http://127.0.0.1:${port}/api/v1/submissions/preflight-scan`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: payload,
        });
        expect(res.status).toBe(401);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    it("maps AuthorizationError, ZodError, and unexpected 500s cleanly in handleControllerError", () => {
      const makeRes = () => {
        const state: { code: number; body: unknown } = { code: 200, body: null };
        const res: ControllerResponse = {
          status(code: number) {
            state.code = code;
            return res;
          },
          json(data) {
            state.body = data;
          },
        };
        return { res, state };
      };

      const authRes = makeRes();
      handleControllerError(new AuthorizationError("Forbidden test", "FORBIDDEN"), authRes.res);
      expect(authRes.state.code).toBe(403);

      const zodErr = Object.assign(new Error("validation"), {
        name: "ZodError",
        issues: [{ message: "Bad field" }],
      });
      const zodRes = makeRes();
      handleControllerError(zodErr, zodRes.res);
      expect(zodRes.state.code).toBe(400);
      expect((zodRes.state.body as { error: string }).error).toBe("Bad field");

      const internalRes = makeRes();
      handleControllerError(new Error("Sensitive DB stack"), internalRes.res, "Safe error");
      expect(internalRes.state.code).toBe(500);
      expect((internalRes.state.body as { error: string }).error).toBe("Safe error");
    });
  });

  describe("Tracks 3 & 4: Worker Drain & Cache Bounds", () => {
    it("drains active workers cleanly when idle and bounds token blacklist cache", async () => {
      VerificationQueueService.stopAcceptingJobs();
      const drained = await VerificationQueueService.drainActiveWorkers(500);
      expect(drained).toBe(true);
      expect(MAX_LOCAL_BLACKLIST_ENTRIES).toBe(10_000);
    });
  });

  describe("Track 6: Readiness Probes, X-Request-Id, Structured Logging & Pluggable Error Sink", () => {
    it("reports ready / degraded / not_ready states accurately in checkReadiness", async () => {
      const allOk = await checkReadiness({
        pingDb: async () => {},
        pingForensics: async () => true,
      });
      expect(allOk.ready).toBe(true);
      expect(allOk.status).toBe("ready");
      expect(allOk.checks).toEqual({ database: "ok", forensics: "ok" });

      const degradedForensics = await checkReadiness({
        pingDb: async () => {},
        pingForensics: async () => false,
      });
      expect(degradedForensics.ready).toBe(true);
      expect(degradedForensics.checks).toEqual({ database: "ok", forensics: "degraded" });

      const dbDown = await checkReadiness({
        pingDb: async () => {
          throw new Error("Connection refused");
        },
        pingForensics: async () => true,
      });
      expect(dbDown.ready).toBe(false);
      expect(dbDown.status).toBe("not_ready");
      expect(dbDown.checks.database).toBe("error");
    });

    it("echoes valid X-Request-Id and replaces unsafe inbound header values on /api/live", async () => {
      expect(sanitizeInboundRequestId("trace-abc_123.4")).toBe("trace-abc_123.4");
      expect(sanitizeInboundRequestId("bad id\r\nInjected: 1")).toMatch(/^req_/);

      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;

      try {
        const resEcho = await fetch(`http://127.0.0.1:${port}/api/live`, {
          headers: { "X-Request-Id": "client-trace-42" },
        });
        expect(resEcho.status).toBe(200);
        expect(resEcho.headers.get("x-request-id")).toBe("client-trace-42");

        const resGenerated = await fetch(`http://127.0.0.1:${port}/api/live`, {
          headers: { "X-Request-Id": "invalid header value!!!" },
        });
        expect(resGenerated.status).toBe(200);
        expect(resGenerated.headers.get("x-request-id")).toMatch(/^req_/);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    it("propagates AsyncLocalStorage requestId into logger and pluggable ErrorReporter sink", () => {
      const captured: ErrorReportEvent[] = [];
      setErrorReporter({
        captureException(event) {
          captured.push(event);
        },
      });

      runWithRequestContext({ requestId: "corr-req-999", userId: "usr-1", role: "admin" }, () => {
        logger.error("Simulated failure", new Error("boom"), { feature: "test" });
      });

      expect(captured).toHaveLength(1);
      expect(captured[0]?.requestId).toBe("corr-req-999");
      expect(captured[0]?.error.message).toBe("boom");
    });

    it("contains zero raw console.log/warn/error calls in backend/src outside logger.ts", () => {
      const srcRoot = path.resolve(__dirname, "../../src");
      const violations: string[] = [];
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (entry.name.endsWith(".ts") && entry.name !== "logger.ts") {
            const content = fs.readFileSync(full, "utf8");
            if (/\bconsole\.(log|warn|error|info|debug)\s*\(/.test(content)) {
              violations.push(path.relative(srcRoot, full));
            }
          }
        }
      };
      walk(srcRoot);
      expect(violations).toEqual([]);
    });
  });
});

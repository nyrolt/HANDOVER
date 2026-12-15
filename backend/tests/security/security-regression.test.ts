import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { app } from "../../src/app";
import { sql } from "../../src/config/database";
import { AuditLogService } from "../../src/modules/security/auditLog.service";
import { submissionController } from "../../src/modules/submissions/submission.controller";
import { marksController } from "../../src/modules/academic/marks.controller";
import { verificationController } from "../../src/modules/submissions/verification.controller";
import type { ControllerRequest, ControllerResponse } from "../../src/modules/auth/auth.controller";
import type { User } from "@handover/shared";
import {
  applyFrontendSecurityHeaders,
  buildFrontendCsp,
  injectScriptNonces,
  resolveConfiguredApiOrigins,
} from "../../../frontend/src/lib/security-headers";

function createMockRes() {
  const headers: Record<string, string> = {};
  const state: { statusCode: number; body: unknown } = { statusCode: 200, body: null };
  const res: ControllerResponse = {
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = v;
    },
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(payload) {
      state.body = payload;
    },
  };
  return { res, state, headers };
}

describe("Security Audit Regression Suite", () => {
  const runTag = crypto.randomUUID().slice(0, 8);
  const attackerIp = `198.51.100.${(crypto.randomBytes(1)[0]! % 200) + 10}`;
  const legitimateIp = `203.0.113.${(crypto.randomBytes(1)[0]! % 200) + 10}`;
  const targetEmail = `antidos.${runTag}@example.com`;
  const auditAction = `test.security.jsonb.${runTag}`;

  afterAll(async () => {
    await sql`
      DELETE FROM public.rate_limit_buckets
      WHERE bucket_key LIKE ${`%${targetEmail}%`}
         OR bucket_key LIKE ${`%${attackerIp}%`}
         OR bucket_key LIKE ${`%${legitimateIp}%`}
    `.catch(() => {});
    await sql`
      DELETE FROM public.security_audit_logs
      WHERE action = ${auditAction}
         OR (action IN ('auth.login.failed', 'auth.login.lockout') AND ip_address IN (${attackerIp}, ${legitimateIp}))
    `.catch(() => {});
  });

  describe("Frontend Production Security Headers & Nonce CSP", () => {
    it("emits unique per-request nonces, rewrites SSR script tags, and sets all companion headers", async () => {
      const sampleHtml =
        '<!doctype html><html><head><script>window.__TSR__={}</script></head><body><script type="module" src="/assets/app.js"></script></body></html>';
      const req = new Request("https://app.handover.example/dashboard", {
        headers: { "x-forwarded-proto": "https" },
      });

      const res1 = await applyFrontendSecurityHeaders(
        new Response(sampleHtml, { headers: { "content-type": "text/html; charset=utf-8" } }),
        req,
        { VITE_API_BASE_URL: "https://api.handover.example" },
      );
      const res2 = await applyFrontendSecurityHeaders(
        new Response(sampleHtml, { headers: { "content-type": "text/html; charset=utf-8" } }),
        req,
        { VITE_API_BASE_URL: "https://api.handover.example" },
      );

      const csp1 = res1.headers.get("content-security-policy") || "";
      const csp2 = res2.headers.get("content-security-policy") || "";
      const nonceMatch1 = csp1.match(/script-src 'self' 'nonce-([^']+)'/);
      const nonceMatch2 = csp2.match(/script-src 'self' 'nonce-([^']+)'/);

      expect(nonceMatch1?.[1]).toBeTruthy();
      expect(nonceMatch2?.[1]).toBeTruthy();
      expect(nonceMatch1![1]).not.toBe(nonceMatch2![1]);

      // Script-src must never weaken to unsafe-inline or unsafe-eval
      const scriptSrcDirective = csp1
        .split(";")
        .map((d) => d.trim())
        .find((d) => d.startsWith("script-src "));
      expect(scriptSrcDirective).toBeDefined();
      expect(scriptSrcDirective).not.toContain("'unsafe-inline'");
      expect(scriptSrcDirective).not.toContain("'unsafe-eval'");

      // Required fonts, API origin, and framing protections
      expect(csp1).toContain("style-src 'self' 'unsafe-inline' https://fonts.googleapis.com");
      expect(csp1).toContain("font-src 'self' data: https://fonts.gstatic.com");
      expect(csp1).toContain(
        "connect-src 'self' https://api.handover.example https://*.supabase.co",
      );
      expect(csp1).toContain("img-src 'self' data: blob: https://api.handover.example");
      expect(csp1).not.toContain("ws://");
      expect(csp1).not.toContain("localhost");
      expect(csp1).not.toContain("127.0.0.1");
      expect(csp1).toContain("frame-ancestors 'none'");
      expect(csp1).toContain("object-src 'none'");
      expect(csp1).toContain("base-uri 'self'");
      expect(csp1).toContain("form-action 'self'");
      expect(csp1).toContain("upgrade-insecure-requests");

      expect(res1.headers.get("x-frame-options")).toBe("DENY");
      expect(res1.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res1.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
      expect(res1.headers.get("permissions-policy")).toBe(
        "camera=(), microphone=(), geolocation=()",
      );
      expect(res1.headers.get("strict-transport-security")).toContain("max-age=63072000");

      const body1 = await res1.text();
      expect(body1).toContain(`<script nonce="${nonceMatch1![1]}">window.__TSR__={}</script>`);
      expect(body1).toContain(
        `<script nonce="${nonceMatch1![1]}" type="module" src="/assets/app.js"></script>`,
      );
    });

    it("omits HSTS and upgrade-insecure-requests on local HTTP requests", () => {
      const csp = buildFrontendCsp({ nonce: "testnonce", isHttps: false });
      expect(csp).not.toContain("upgrade-insecure-requests");
      expect(injectScriptNonces('<script nonce="existing"></script>', "new")).toBe(
        '<script nonce="existing"></script>',
      );
    });

    it("permits loopback dev API and Vite HMR WebSocket origins in development without weakening script-src", async () => {
      const devReq = new Request("http://localhost:5173/dashboard");
      const devRes = await applyFrontendSecurityHeaders(
        new Response("<!doctype html><html><head><script>window.__DEV__=1</script></head></html>", {
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
        devReq,
        { NODE_ENV: "development" },
      );

      const devCsp = devRes.headers.get("content-security-policy") || "";
      const scriptSrc = devCsp
        .split(";")
        .map((d) => d.trim())
        .find((d) => d.startsWith("script-src "));
      expect(scriptSrc).toMatch(/^script-src 'self' 'nonce-[A-Za-z0-9+/=]+'$/);
      expect(scriptSrc).not.toContain("'unsafe-inline'");
      expect(scriptSrc).not.toContain("'unsafe-eval'");

      expect(devCsp).toContain(
        "connect-src 'self' http://localhost:5000 http://127.0.0.1:5000 ws://localhost:5173 ws://127.0.0.1:5173 https://*.supabase.co",
      );
      expect(devCsp).toContain(
        "img-src 'self' data: blob: http://localhost:5000 http://127.0.0.1:5000",
      );
      expect(devRes.headers.get("strict-transport-security")).toBeNull();

      // Custom configured dev API port expands only its loopback twin and excludes default 5000
      const customDevOrigins = resolveConfiguredApiOrigins(
        { NODE_ENV: "development", VITE_API_BASE_URL: "http://127.0.0.1:5050/api" },
        { isDev: true },
      );
      expect(customDevOrigins).toEqual(["http://127.0.0.1:5050", "http://localhost:5050"]);

      // Production with no explicit API URL never leaks localhost or ws:// into connect-src
      const prodSameOriginRes = await applyFrontendSecurityHeaders(
        new Response("<!doctype html><html><body></body></html>", {
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
        new Request("https://handover.example/dashboard"),
        { NODE_ENV: "production" },
      );
      const prodCsp = prodSameOriginRes.headers.get("content-security-policy") || "";
      expect(prodCsp).toContain("connect-src 'self' https://*.supabase.co");
      expect(prodCsp).not.toContain("localhost");
      expect(prodCsp).not.toContain("127.0.0.1");
      expect(prodCsp).not.toContain("ws://");
    });

    it("verifies static hosting configs (_headers, vercel.json) and vite.config.ts security posture", () => {
      const repoRoot = path.resolve(__dirname, "../../..");
      const cfHeaders = fs.readFileSync(
        path.join(repoRoot, "frontend", "public", "_headers"),
        "utf8",
      );
      expect(cfHeaders).toContain("X-Frame-Options: DENY");
      expect(cfHeaders).toContain("X-Content-Type-Options: nosniff");
      expect(cfHeaders).toContain("frame-ancestors 'none'");
      expect(cfHeaders).toContain("https://fonts.googleapis.com");
      expect(cfHeaders).toContain("https://fonts.gstatic.com");

      const vercelRaw = fs.readFileSync(path.join(repoRoot, "vercel.json"), "utf8");
      const vercelCfg = JSON.parse(vercelRaw) as {
        headers?: Array<{ headers: Array<{ key: string; value: string }> }>;
      };
      const vercelHeaderKeys = (vercelCfg.headers?.[0]?.headers || []).map((h) => h.key);
      expect(vercelHeaderKeys).toEqual(
        expect.arrayContaining([
          "X-Frame-Options",
          "X-Content-Type-Options",
          "Referrer-Policy",
          "Permissions-Policy",
          "Content-Security-Policy",
        ]),
      );

      const viteCfg = fs.readFileSync(path.join(repoRoot, "frontend", "vite.config.ts"), "utf8");
      expect(viteCfg).toContain('host: "127.0.0.1"');
      expect(viteCfg).toContain("sourcemap: false");
      expect(viteCfg).toContain("X-Frame-Options");
      expect(viteCfg).toContain(".env");
      expect(viteCfg).not.toContain("'unsafe-eval'");

      // Ensure frontend/shared disable Zod v4 JIT eval probe under strict CSP
      const rootRoute = fs.readFileSync(
        path.join(repoRoot, "frontend", "src", "routes", "__root.tsx"),
        "utf8",
      );
      expect(rootRoute).toContain("z.config({ jitless: true })");
    });

    it("ensures 500 error recovery page has zero inline event handlers and passes strict nonce CSP", async () => {
      const { renderErrorPage } = await import("../../../frontend/src/lib/error-page");
      const rawHtml = renderErrorPage();

      expect(rawHtml).not.toMatch(/\son[a-z]+\s*=/i);
      expect(rawHtml).not.toMatch(/<script\b/i);
      expect(rawHtml).toContain('href=""');
      expect(rawHtml).toContain('href="/"');

      const secured = await applyFrontendSecurityHeaders(
        new Response(rawHtml, {
          status: 500,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
        new Request("https://handover.example/dashboard"),
        { NODE_ENV: "production" },
      );
      const csp = secured.headers.get("content-security-policy") || "";
      expect(csp).toMatch(/script-src 'self' 'nonce-[^']+'/);
      const scriptDirective = csp.split(";").find((d) => d.trim().startsWith("script-src")) || "";
      expect(scriptDirective).not.toContain("'unsafe-inline'");
      const securedBody = await secured.text();
      expect(securedBody).not.toMatch(/\son[a-z]+\s*=/i);
    });

    it("removes all unrelated Devxa branding and third-party decorative components from Handover UI", () => {
      const repoRoot = path.resolve(__dirname, "../../..");
      const filesToCheck = [
        path.join(repoRoot, "frontend", "src", "routes", "index.tsx"),
        path.join(repoRoot, "frontend", "src", "features", "auth", "DashboardMockup.tsx"),
        path.join(repoRoot, "frontend", "src", "features", "dashboard", "TeacherOverview.tsx"),
      ];

      for (const filePath of filesToCheck) {
        const content = fs.readFileSync(filePath, "utf8");
        expect(content, `${path.basename(filePath)} must not reference Devxa`).not.toMatch(
          /devxa/i,
        );
        expect(content).not.toContain("Post Call");
        expect(content).not.toContain("AgentBentoGrid");
        expect(content).not.toContain("InteractiveParticles");
        expect(content).not.toContain("KineticTextLoader");
      }
    });
  });

  describe("Anti-DoS Login Rate Limiting & Lockout Isolation", () => {
    it("locks out an attacker IP after repeated failures without locking out the same account from another IP", async () => {
      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;

      try {
        for (let i = 0; i < 5; i++) {
          const res = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Origin: "http://localhost:5173",
              "X-Forwarded-For": attackerIp,
            },
            body: JSON.stringify({ email: targetEmail, password: "WrongPassword123!" }),
          });
          expect(res.status).toBe(401);
        }

        // 6th attempt from the same attacker IP is locked out (429 + Retry-After)
        const attackerLocked = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://localhost:5173",
            "X-Forwarded-For": attackerIp,
          },
          body: JSON.stringify({ email: targetEmail, password: "WrongPassword123!" }),
        });
        expect(attackerLocked.status).toBe(429);
        expect(Number(attackerLocked.headers.get("retry-after") || "0")).toBeGreaterThan(0);

        // Legitimate user on a different IP is NOT DoS-locked by the remote attacker (401 for bad pwd, not 429)
        const legitIpAttempt = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://localhost:5173",
            "X-Forwarded-For": legitimateIp,
          },
          body: JSON.stringify({ email: targetEmail, password: "WrongPassword123!" }),
        });
        expect(legitIpAttempt.status).toBe(401);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  });

  describe("Defense-in-Depth Authorization, Batch Caps & Audit Log JSONB Integrity", () => {
    const studentActor: User = {
      id: "usr-reg-student",
      institutionId: "inst-college-1",
      email: "student.reg@example.com",
      name: "Regression Student",
      role: "student",
      createdAt: new Date().toISOString(),
    };
    const teacherActor: User = {
      id: "usr-reg-teacher",
      institutionId: "inst-college-1",
      email: "teacher.reg@example.com",
      name: "Regression Teacher",
      role: "teacher",
      createdAt: new Date().toISOString(),
    };

    it("forbids students from calling inspectForensics directly (403)", async () => {
      const { res, state } = createMockRes();
      await submissionController.inspectForensics(
        { user: studentActor, params: { id: "sub-any" }, body: {} } as ControllerRequest,
        res,
      );
      expect(state.statusCode).toBe(403);
    });

    it("rejects oversized bulk marks updates (>500) with 400", async () => {
      const { res, state } = createMockRes();
      const oversized = Array.from({ length: 501 }, (_, i) => ({
        studentId: `stu-${i}`,
        marks: { internalMarks: 10 },
      }));
      await marksController.bulkUpdateMarks(
        { user: teacherActor, body: { updates: oversized } } as ControllerRequest<{
          updates: Array<{ studentId: string; marks: Record<string, unknown> }>;
        }>,
        res,
      );
      expect(state.statusCode).toBe(400);
    });

    it("rejects oversized or malformed submissionIds in triggerBulkVerification with 400", async () => {
      const { res, state } = createMockRes();
      const oversizedIds = Array.from({ length: 101 }, (_, i) => `sub-${i}`);
      await verificationController.triggerBulkVerification(
        { user: teacherActor, body: { submissionIds: oversizedIds } } as ControllerRequest,
        res,
      );
      expect(state.statusCode).toBe(400);
    });

    it("persists security_audit_logs metadata as a native JSONB object (not double-encoded string)", async () => {
      await AuditLogService.record({
        institutionId: "inst-college-1",
        actorUserId: teacherActor.id,
        actorRole: teacherActor.role,
        action: auditAction,
        resourceType: "security_test",
        outcome: "SUCCESS",
        metadata: { probe: "ok", apiKey: "must_be_redacted" },
      });

      const [row] = await sql<
        Array<{ json_type: string; probe_val: string | null; key_val: string | null }>
      >`
        SELECT
          jsonb_typeof(metadata) AS json_type,
          metadata->>'probe' AS probe_val,
          metadata->>'apiKey' AS key_val
        FROM public.security_audit_logs
        WHERE action = ${auditAction}
        ORDER BY created_at DESC
        LIMIT 1
      `;
      expect(row?.json_type).toBe("object");
      expect(row?.probe_val).toBe("ok");
      expect(row?.key_val).toBeNull();
    });
  });

  describe("Native NGINX Load Balancer Configs (Local & Production)", () => {
    const repoRoot = path.resolve(__dirname, "../../..");

    it("verifies nginx.local.conf upstreams, least_conn, failover, WebSocket HMR, and local debug header", () => {
      const localConf = fs.readFileSync(
        path.join(repoRoot, "infrastructure", "nginx", "nginx.local.conf"),
        "utf8",
      );
      expect(localConf).toContain("listen 127.0.0.1:8080;");
      expect(localConf).toContain("pid .nginx-runtime/nginx.pid;");
      expect(localConf).toContain("upstream handover_api_pool");
      expect(localConf).toContain("least_conn;");
      expect(localConf).toContain("server 127.0.0.1:5001 max_fails=2 fail_timeout=10s;");
      expect(localConf).toContain("server 127.0.0.1:5002 max_fails=2 fail_timeout=10s;");
      expect(localConf).toContain("upstream handover_frontend_pool");
      expect(localConf).toContain("server 127.0.0.1:5173");
      expect(localConf).toContain("location = /healthz");
      expect(localConf).toContain('return 200 "ok\\n";');
      expect(localConf).toContain("client_max_body_size  30m;");
      expect(localConf).toContain(
        "proxy_next_upstream error timeout invalid_header http_502 http_503 http_504;",
      );
      expect(localConf).toContain("proxy_set_header X-Real-IP");
      expect(localConf).toContain("proxy_set_header X-Forwarded-For");
      expect(localConf).toContain("proxy_set_header X-Forwarded-Proto");
      expect(localConf).toContain("proxy_set_header Upgrade");
      expect(localConf).toContain("add_header X-LB-Upstream $upstream_addr always;");
      expect(localConf).not.toMatch(/add_header\s+Content-Security-Policy/i);

      const gitignore = fs.readFileSync(path.join(repoRoot, ".gitignore"), "utf8");
      expect(gitignore).toContain(".nginx-runtime/");
    });

    it("verifies production nginx.conf aligns body limits, failover, headers, and never leaks upstream IPs or static CSP", () => {
      const prodConf = fs.readFileSync(
        path.join(repoRoot, "infrastructure", "nginx", "nginx.conf"),
        "utf8",
      );
      expect(prodConf).toContain("least_conn;");
      expect(prodConf).toContain("client_max_body_size  30m;");
      expect(prodConf).toContain(
        "proxy_next_upstream error timeout invalid_header http_502 http_503 http_504;",
      );
      expect(prodConf).toContain("proxy_set_header X-Real-IP");
      expect(prodConf).toContain("proxy_set_header X-Forwarded-For");
      expect(prodConf).toContain("proxy_set_header X-Forwarded-Proto");
      expect(prodConf).not.toMatch(/add_header\s+Content-Security-Policy/i);
      expect(prodConf).not.toContain("X-LB-Upstream");
      expect(prodConf).not.toContain("$upstream_addr");
      expect(prodConf).toContain("include ../firewall/stage1-edge/cloudflare-real-ip.conf;");
      expect(prodConf).toContain("include ../firewall/stage3-nginx-waf/waf-zones.conf;");
      expect(prodConf).toContain("include ../firewall/stage3-nginx-waf/waf-rules.conf;");
    });
  });

  describe("5-Stage Firewall Directory Layout, NGINX Includes & Stage 4 Express Guards", () => {
    const repoRoot = path.resolve(__dirname, "../../..");

    it("verifies all 5 firewall stage directories, NGINX include targets, and ModSecurity/RLS artifacts", () => {
      const requiredFiles = [
        "infrastructure/firewall/README.md",
        "infrastructure/firewall/stage1-edge/cloudflare-real-ip.conf",
        "infrastructure/firewall/stage1-edge/edge-rules.md",
        "infrastructure/firewall/stage2-network/ufw-setup.sh",
        "infrastructure/firewall/stage2-network/fail2ban-jail.local",
        "infrastructure/firewall/stage3-nginx-waf/waf-zones.conf",
        "infrastructure/firewall/stage3-nginx-waf/waf-rules.conf",
        "infrastructure/firewall/stage3-nginx-waf/modsecurity.conf",
        "infrastructure/firewall/stage5-data-zerotrust/rls-verification.sql",
        "infrastructure/firewall/stage5-data-zerotrust/internal-boundaries.md",
        "backend/src/middleware/stage4-app-firewall/index.ts",
        "backend/src/middleware/stage4-app-firewall/content-type.guard.ts",
        "backend/src/middleware/stage4-app-firewall/payload-hygiene.guard.ts",
        "backend/src/middleware/stage4-app-firewall/firewall-audit.ts",
      ];
      for (const rel of requiredFiles) {
        expect(fs.existsSync(path.join(repoRoot, rel)), `Missing required file: ${rel}`).toBe(true);
      }

      const localConf = fs.readFileSync(
        path.join(repoRoot, "infrastructure", "nginx", "nginx.local.conf"),
        "utf8",
      );
      expect(localConf).toContain("include ../firewall/stage3-nginx-waf/waf-zones.conf;");
      expect(localConf).toContain("include ../firewall/stage3-nginx-waf/waf-rules.conf;");

      const wafRules = fs.readFileSync(
        path.join(repoRoot, "infrastructure", "firewall", "stage3-nginx-waf", "waf-rules.conf"),
        "utf8",
      );
      expect(wafRules).toContain("return 405;");
      expect(wafRules).toContain("return 403;");
      expect(wafRules).not.toMatch(/add_header\s+Content-Security-Policy/i);

      const modsec = fs.readFileSync(
        path.join(repoRoot, "infrastructure", "firewall", "stage3-nginx-waf", "modsecurity.conf"),
        "utf8",
      );
      expect(modsec).toContain("SecRuleEngine DetectionOnly");
      expect(modsec).toContain("SecRequestBodyLimit 31457280");
    });

    it("enforces Stage 4 Content-Type (415), prototype pollution, null bytes, nesting depth (>12), and allows multipart code/SQL uploads without false positives", async () => {
      const { contentTypeGuard, payloadHygieneGuard } =
        await import("../../src/middleware/stage4-app-firewall");

      // 1. Live HTTP check through Express app: unsupported write Content-Type -> 415
      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;

      try {
        const res415 = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
          method: "POST",
          headers: {
            "Content-Type": "text/plain",
            Origin: "http://localhost:5173",
          },
          body: "hello=world",
        });
        expect(res415.status).toBe(415);

        // 2. Prototype pollution payload -> 400
        const resProto = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://localhost:5173",
          },
          body: '{"__proto__":{"polluted":true}}',
        });
        expect(resProto.status).toBe(400);

        // 3. Deep JSON nesting (>12 levels) -> 400
        let deep: Record<string, unknown> = { leaf: 1 };
        for (let i = 0; i < 15; i++) deep = { nested: deep };
        const resDeep = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://localhost:5173",
          },
          body: JSON.stringify(deep),
        });
        expect(resDeep.status).toBe(400);

        // 4. Null byte in JSON body -> 400
        const resNull = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://localhost:5173",
          },
          body: JSON.stringify({ email: "student\u0000@example.com", password: "Password123!" }),
        });
        expect(resNull.status).toBe(400);
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }

      // 5. Direct guard check: legitimate multipart/form-data upload containing SQL/code passes both guards with zero false positives
      let ctNextCalled = false;
      let hygieneNextCalled = false;
      const multipartReq = {
        method: "POST",
        path: "/api/submissions",
        originalUrl: "/api/submissions",
        ip: "127.0.0.1",
        headers: {
          "content-type": "multipart/form-data; boundary=----HandoverTestBoundary",
          "content-length": "256",
        },
        query: {},
        body: {
          codeSnippet: "SELECT * FROM students; DROP TABLE temp_scratch; const x = '<script>';",
        },
      } as unknown as Parameters<typeof contentTypeGuard>[0];
      const mockRes = createMockRes().res as unknown as Parameters<typeof contentTypeGuard>[1];

      contentTypeGuard(multipartReq, mockRes, () => {
        ctNextCalled = true;
      });
      payloadHygieneGuard(multipartReq, mockRes, () => {
        hygieneNextCalled = true;
      });
      expect(ctNextCalled).toBe(true);
      expect(hygieneNextCalled).toBe(true);
    });
  });
});

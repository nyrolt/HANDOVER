import crypto from "crypto";
import fs from "fs";
import path from "path";
import http from "http";
import { describe, it, expect, afterAll } from "vitest";
import type { Request, Response } from "express";
import { sql } from "../../server/db/supabase";
import { app } from "../../server/index";
import { encryptAtRest, decryptAtRest, validateVaultKeyConfig } from "../services/cryptoVault";
import { TokenBlacklistService } from "../services/tokenBlacklist";
import { fivePhaseFirewall, assertAllowedEgressUrl } from "../../server/middleware/firewall";
import { authController } from "../controllers/authController";
import { SubjectScannerService } from "../services/subjectScannerService";
import type { User } from "../models/types";
import type { ControllerRequest, ControllerResponse } from "../controllers/authController";

const instId = "inst-college-1";
const createdSubjectIds: string[] = [];
const createdBlacklistHashes: string[] = [];
const dailyTestEmail = `daily.limit.${crypto.randomUUID().slice(0, 8)}@example.com`;
const dailyTestIp = `198.51.100.${Math.floor(Math.random() * 200) + 10}`;

let userA: User;
let userB: User;

async function ensureSeedUsers() {
  const rows = await sql<
    Array<{
      id: string;
      institution_id: string;
      email: string;
      name: string;
      role: "teacher" | "student" | "admin";
    }>
  >`
    SELECT id, institution_id, email, name, role
    FROM public.users
    WHERE institution_id = ${instId}
    ORDER BY created_at ASC
    LIMIT 2
  `;
  const first = rows[0]!;
  const second = rows[1] || first;
  userA = {
    id: first.id,
    institutionId: first.institution_id,
    email: first.email,
    name: first.name,
    role: first.role,
    createdAt: new Date().toISOString(),
  };
  userB = {
    id: second.id === first.id ? `usr_other_${crypto.randomUUID().slice(0, 8)}` : second.id,
    institutionId: second.institution_id,
    email: second.email,
    name: second.name,
    role: second.role,
    createdAt: new Date().toISOString(),
  };
}

afterAll(async () => {
  for (const id of createdSubjectIds) {
    await sql`DELETE FROM public.scanner_subjects WHERE id = ${id}`;
  }
  for (const h of createdBlacklistHashes) {
    await sql`DELETE FROM public.token_blacklist WHERE token_hash = ${h}`;
  }
  await sql`DELETE FROM public.rate_limit_buckets WHERE bucket_key LIKE ${`%${dailyTestEmail}%`} OR bucket_key LIKE ${`%${dailyTestIp}%`}`;
});

function mockExpressRes() {
  const headers: Record<string, string> = {};
  const state: { statusCode: number; body: unknown; nextCalled: boolean } = {
    statusCode: 200,
    body: null,
    nextCalled: false,
  };
  const res = {
    locals: {} as Record<string, unknown>,
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = v;
    },
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(body: unknown) {
      state.body = body;
      return res;
    },
  } as unknown as Response;
  const next = () => {
    state.nextCalled = true;
  };
  return { res, headers, state, next };
}

describe("Security Architecture: AES-256-GCM, Token Blacklist, 5-Phase Firewall, 3/Day Login Limit & AI Subject Scanner", () => {
  it("encrypts and decrypts sensitive data at rest with AES-256-GCM and unique IVs", () => {
    const secret = "Confidential Legal Contract Clause 4.2 — Indemnification";
    const c1 = encryptAtRest(secret);
    const c2 = encryptAtRest(secret);
    expect(c1).not.toBe(c2);
    expect(c1).not.toContain("Confidential");
    expect(decryptAtRest(c1)).toBe(secret);
    expect(decryptAtRest(c2)).toBe(secret);
    const tampered = `${c1.slice(0, -1)}${c1.endsWith("0") ? "1" : "0"}`;
    expect(() => decryptAtRest(tampered)).toThrow();
  });

  it("blacklists revoked tokens in Postgres with TTL and rejects reuse", async () => {
    const token = crypto.randomBytes(32).toString("hex");
    createdBlacklistHashes.push(crypto.createHash("sha256").update(token).digest("hex"));
    expect(await TokenBlacklistService.isTokenBlacklisted(token)).toBe(false);
    await TokenBlacklistService.revokeToken(token, { reason: "test_revoke", ttlSeconds: 300 });
    expect(await TokenBlacklistService.isTokenBlacklisted(token)).toBe(true);
  });

  it("enforces all 5 firewall phases and emits cryptographic per-request CSP nonces", () => {
    // Phase 3 WAF: SQLi / traversal blocked
    const wafMock = mockExpressRes();
    fivePhaseFirewall(
      {
        originalUrl: "/api/test?q=../../etc/passwd",
        headers: {},
        ip: "127.0.0.1",
      } as unknown as Request,
      wafMock.res,
      wafMock.next,
    );
    expect(wafMock.state.statusCode).toBe(403);
    expect(wafMock.state.nextCalled).toBe(false);

    // Phase 4 Bad bot blocked
    const botMock = mockExpressRes();
    fivePhaseFirewall(
      {
        originalUrl: "/api/health",
        headers: { "user-agent": "sqlmap/1.7" },
        ip: "127.0.0.1",
      } as unknown as Request,
      botMock.res,
      botMock.next,
    );
    expect(botMock.state.statusCode).toBe(403);

    // Phase 4 Prototype pollution blocked
    const protoMock = mockExpressRes();
    const maliciousBody = JSON.parse('{"__proto__":{"isAdmin":true}}');
    fivePhaseFirewall(
      {
        originalUrl: "/api/health",
        headers: {},
        body: maliciousBody,
        ip: "127.0.0.1",
      } as unknown as Request,
      protoMock.res,
      protoMock.next,
    );
    expect(protoMock.state.statusCode).toBe(400);

    // Phase 5 Egress SSRF guard
    expect(() => assertAllowedEgressUrl("http://169.254.169.254/latest/meta-data/")).toThrow(
      "Blocked SSRF target",
    );
    expect(assertAllowedEgressUrl("http://127.0.0.1:8001/api/inspect").hostname).toBe("127.0.0.1");

    // Clean request receives per-request nonce CSP without unsafe-inline
    const ok1 = mockExpressRes();
    const ok2 = mockExpressRes();
    fivePhaseFirewall(
      {
        originalUrl: "/api/health",
        headers: { "user-agent": "Mozilla/5.0" },
        ip: "127.0.0.1",
      } as unknown as Request,
      ok1.res,
      ok1.next,
    );
    fivePhaseFirewall(
      {
        originalUrl: "/api/health",
        headers: { "user-agent": "Mozilla/5.0" },
        ip: "127.0.0.1",
      } as unknown as Request,
      ok2.res,
      ok2.next,
    );
    expect(ok1.state.nextCalled).toBe(true);
    expect(ok1.headers["content-security-policy"]).toContain("default-src 'self'");
    expect(ok1.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(ok1.headers["content-security-policy"]).toContain("object-src 'none'");
    expect(ok1.headers["content-security-policy"]).toContain("upgrade-insecure-requests");
    expect(ok1.headers["content-security-policy"]).not.toContain("unsafe-inline");
    expect(ok1.res.locals["cspNonce"]).not.toBe(ok2.res.locals["cspNonce"]);
  });

  it("enforces strict 3/day login rate limit with Retry-After header when enabled", async () => {
    const prev = process.env["ENFORCE_DAILY_LOGIN_LIMIT"];
    process.env["ENFORCE_DAILY_LOGIN_LIMIT"] = "true";
    try {
      let lastStatus = 0;
      let retryAfter = "";
      for (let i = 0; i < 4; i++) {
        const headers: Record<string, string> = {};
        let statusCode = 200;
        const req = {
          ip: dailyTestIp,
          headers: {},
          body: { email: dailyTestEmail, password: "WrongPassword123!" },
        } as unknown as ControllerRequest<{ email: string; password: string }>;
        const res = {
          setHeader(k: string, v: string) {
            headers[k.toLowerCase()] = v;
          },
          status(code: number) {
            statusCode = code;
            return res;
          },
          json() {
            return res;
          },
        } as unknown as ControllerResponse;
        await authController.login(req, res);
        lastStatus = statusCode;
        retryAfter = headers["retry-after"] || "";
      }
      expect(lastStatus).toBe(429);
      expect(Number(retryAfter)).toBeGreaterThan(0);
    } finally {
      if (prev === undefined) delete process.env["ENFORCE_DAILY_LOGIN_LIMIT"];
      else process.env["ENFORCE_DAILY_LOGIN_LIMIT"] = prev;
    }
  });

  it("isolates subject workspaces, encrypts scanned text at rest, and blocks spoofed HTML uploads", async () => {
    await ensureSeedUsers();
    const subj = await SubjectScannerService.createSubject(userA, {
      name: "Physics",
      description: "Quantum mechanics & thermodynamics notes",
    });
    createdSubjectIds.push(subj.id);

    const sampleText =
      "Quantum mechanics describes how energy and momentum behave at atomic scales. Thermodynamics governs entropy and wave-particle duality.";
    const scanned = await SubjectScannerService.scanDocument(userA, subj.id, {
      filename: "quantum-notes.txt",
      contentBase64: Buffer.from(sampleText, "utf8").toString("base64"),
    });
    expect(scanned).not.toBeNull();
    expect(scanned!.encryptedAtRest).toBe(true);
    expect(scanned!.tags).toContain("Physics");
    expect(scanned!.tags).toContain("quantum");

    // Verify stored ciphertext in Postgres does not contain plaintext
    const [rawRow] = await sql<Array<{ encrypted_extracted_text: string }>>`
      SELECT encrypted_extracted_text FROM public.scanner_documents WHERE id = ${scanned!.id}
    `;
    expect(rawRow!.encrypted_extracted_text.startsWith("v2:")).toBe(true);
    expect(rawRow!.encrypted_extracted_text).not.toContain("Quantum mechanics");

    // Verify strict subject isolation for another user
    const otherDocs = await SubjectScannerService.listDocuments(userB, subj.id);
    expect(otherDocs).toBeNull();

    // Verify HTML/XSS payload is rejected
    await expect(
      SubjectScannerService.scanDocument(userA, subj.id, {
        filename: "fake.txt",
        contentBase64: Buffer.from("<html><script>alert(1)</script></html>", "utf8").toString(
          "base64",
        ),
      }),
    ).rejects.toThrow();
  });

  it("fails fast on missing or invalid VAULT_ENCRYPTION_KEY in production and supports keyVersion rotation", () => {
    const prevEnv = process.env["NODE_ENV"];
    const prevVault = process.env["VAULT_ENCRYPTION_KEY"];
    const prevData = process.env["DATA_ENCRYPTION_KEY"];
    const prevVer = process.env["VAULT_KEY_VERSION"];
    const prevLegacy = process.env["VAULT_LEGACY_KEYS"];

    try {
      process.env["NODE_ENV"] = "production";
      delete process.env["VAULT_ENCRYPTION_KEY"];
      delete process.env["DATA_ENCRYPTION_KEY"];
      expect(() => validateVaultKeyConfig()).toThrow("VAULT_ENCRYPTION_KEY is required");

      process.env["VAULT_ENCRYPTION_KEY"] = "not-a-valid-32-byte-key";
      expect(() => validateVaultKeyConfig()).toThrow("exact 32-byte key");

      const keyV1 = crypto.randomBytes(32).toString("hex");
      const keyV2 = crypto.randomBytes(32).toString("hex");
      process.env["VAULT_ENCRYPTION_KEY"] = keyV1;
      process.env["VAULT_KEY_VERSION"] = "k1";
      const encryptedWithV1 = encryptAtRest("Rotated secret payload");
      expect(encryptedWithV1.startsWith("v2:k1:")).toBe(true);

      // Rotate to k2 while keeping k1 in VAULT_LEGACY_KEYS
      process.env["VAULT_ENCRYPTION_KEY"] = keyV2;
      process.env["VAULT_KEY_VERSION"] = "k2";
      process.env["VAULT_LEGACY_KEYS"] = JSON.stringify({ k1: keyV1 });

      expect(decryptAtRest(encryptedWithV1)).toBe("Rotated secret payload");
      const encryptedWithV2 = encryptAtRest("New payload under k2");
      expect(encryptedWithV2.startsWith("v2:k2:")).toBe(true);
      expect(decryptAtRest(encryptedWithV2)).toBe("New payload under k2");
    } finally {
      if (prevEnv === undefined) delete process.env["NODE_ENV"];
      else process.env["NODE_ENV"] = prevEnv;
      if (prevVault === undefined) delete process.env["VAULT_ENCRYPTION_KEY"];
      else process.env["VAULT_ENCRYPTION_KEY"] = prevVault;
      if (prevData === undefined) delete process.env["DATA_ENCRYPTION_KEY"];
      else process.env["DATA_ENCRYPTION_KEY"] = prevData;
      if (prevVer === undefined) delete process.env["VAULT_KEY_VERSION"];
      else process.env["VAULT_KEY_VERSION"] = prevVer;
      if (prevLegacy === undefined) delete process.env["VAULT_LEGACY_KEYS"];
      else process.env["VAULT_LEGACY_KEYS"] = prevLegacy;
    }
  });

  it("prunes expired rows from public.token_blacklist without deleting active tokens", async () => {
    const expiredHash = crypto
      .createHash("sha256")
      .update(`expired-${crypto.randomUUID()}`)
      .digest("hex");
    const activeToken = `active-${crypto.randomBytes(24).toString("hex")}`;
    const activeHash = crypto.createHash("sha256").update(activeToken).digest("hex");
    createdBlacklistHashes.push(expiredHash, activeHash);

    await sql`
      INSERT INTO public.token_blacklist (token_hash, reason, expires_at)
      VALUES (${expiredHash}, 'test_expired', NOW() - INTERVAL '5 minutes')
    `;
    await TokenBlacklistService.revokeToken(activeToken, {
      reason: "test_active",
      ttlSeconds: 600,
    });

    const prunedCount = await TokenBlacklistService.pruneExpiredTokens();
    expect(prunedCount).toBeGreaterThanOrEqual(1);

    const remainingExpired = await sql`
      SELECT token_hash FROM public.token_blacklist WHERE token_hash = ${expiredHash}
    `;
    expect(remainingExpired.length).toBe(0);
    expect(await TokenBlacklistService.isTokenBlacklisted(activeToken)).toBe(true);
  });

  it("isolates real client IPs behind NGINX trust proxy and rejects spoofed X-Forwarded-For bypass", async () => {
    const prevDaily = process.env["ENFORCE_DAILY_LOGIN_LIMIT"];
    process.env["ENFORCE_DAILY_LOGIN_LIMIT"] = "true";
    const ipVictim = `203.0.113.${Math.floor(Math.random() * 100) + 10}`;
    const ipOther = `203.0.113.${Math.floor(Math.random() * 100) + 120}`;
    const emailA = `xff.a.${crypto.randomUUID().slice(0, 6)}@example.com`;
    const emailB = `xff.b.${crypto.randomUUID().slice(0, 6)}@example.com`;

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;

    try {
      // 3 failed logins from ipVictim even when client spoofs left-most XFF header
      for (let i = 0; i < 3; i++) {
        await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://localhost:5173",
            "X-Forwarded-For": `10.99.99.${i + 1}, ${ipVictim}`,
          },
          body: JSON.stringify({ email: emailA, password: "WrongPassword123!" }),
        });
      }

      // 4th attempt from ipVictim with another spoofed left-most IP must still be locked out (429)
      const lockedRes = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:5173",
          "X-Forwarded-For": `10.88.88.88, ${ipVictim}`,
        },
        body: JSON.stringify({ email: emailB, password: "WrongPassword123!" }),
      });
      expect(lockedRes.status).toBe(429);
      expect(Number(lockedRes.headers.get("retry-after") || "0")).toBeGreaterThan(0);

      // Separate real client IP (ipOther) behind NGINX is NOT locked out (gets 401, not 429)
      const otherIpRes = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:5173",
          "X-Forwarded-For": ipOther,
        },
        body: JSON.stringify({ email: emailB, password: "WrongPassword123!" }),
      });
      expect(otherIpRes.status).toBe(401);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await sql`DELETE FROM public.rate_limit_buckets WHERE bucket_key LIKE ${`%${ipVictim}%`} OR bucket_key LIKE ${`%${ipOther}%`} OR bucket_key LIKE ${`%${emailA}%`} OR bucket_key LIKE ${`%${emailB}%`}`;
      if (prevDaily === undefined) delete process.env["ENFORCE_DAILY_LOGIN_LIMIT"];
      else process.env["ENFORCE_DAILY_LOGIN_LIMIT"] = prevDaily;
    }
  });

  it("ensures /scanner UI contains zero inline style/script tags for strict nonce CSP", () => {
    const repoRoot = path.resolve(__dirname, "..", "..");
    const scannerFiles = [
      path.join(repoRoot, "frontend", "src", "components", "scanner", "SubjectDocumentScanner.tsx"),
      path.join(repoRoot, "frontend", "src", "routes", "scanner.tsx"),
    ];
    for (const filePath of scannerFiles) {
      const content = fs.readFileSync(filePath, "utf8");
      expect(content).not.toMatch(/\bstyle\s*=\s*\{\{/);
      expect(content).not.toMatch(/<style[\s>]/i);
      expect(content).not.toMatch(/<script[\s>]/i);
    }
  });
});

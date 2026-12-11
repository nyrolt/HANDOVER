import crypto from "crypto";
import { describe, it, expect, afterAll } from "vitest";
import type { Request, Response } from "express";
import { sql } from "../../server/db/supabase";
import { encryptAtRest, decryptAtRest } from "../services/cryptoVault";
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
    expect(rawRow!.encrypted_extracted_text.startsWith("v1:")).toBe(true);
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
});

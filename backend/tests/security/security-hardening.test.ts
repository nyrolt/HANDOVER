import crypto from "crypto";
import { describe, it, expect, afterAll } from "vitest";
import { sql } from "../../src/config/database";
import { PersistentRateLimiter } from "../../src/modules/security/persistentRateLimiter";
import { AuditLogService } from "../../src/modules/security/auditLog.service";
import { provisionFacultySchema } from "../../src/modules/admin/admin.service";
import { MarketplaceService } from "../../src/modules/marketplace/marketplace.service";
import type { User } from "@handover/shared";

const instId = "inst-college-1";
const testKeys: string[] = [];
const testAuditAction = `test.audit.${crypto.randomUUID().slice(0, 8)}`;

const adminUser: User = {
  id: "adm_sec_test",
  institutionId: instId,
  email: "admin.sec@college.edu",
  name: "Admin Sec",
  role: "admin",
  createdAt: new Date().toISOString(),
};

const studentUser: User = {
  id: "stu_sec_test",
  institutionId: instId,
  email: "student.sec@college.edu",
  name: "Student Sec",
  role: "student",
  createdAt: new Date().toISOString(),
};

afterAll(async () => {
  for (const k of testKeys) {
    await sql`DELETE FROM public.rate_limit_buckets WHERE bucket_key = ${k}`;
  }
  await sql`DELETE FROM public.security_audit_logs WHERE action = ${testAuditAction}`;
});

describe("Security Hardening: RLS, Persistent Rate Limiting, Audit Logs, Uploads & Passwords", () => {
  it("enforces Postgres Row-Level Security on all core public tables", async () => {
    const rows = await sql<Array<{ tablename: string; rowsecurity: boolean }>>`
      SELECT tablename, rowsecurity
      FROM pg_tables
      WHERE schemaname = 'public'
        AND tablename IN (
          'users',
          'user_sessions',
          'students',
          'marks',
          'assignment_submissions',
          'marketplace_listings',
          'security_audit_logs',
          'rate_limit_buckets'
        )
    `;
    expect(rows.length).toBe(8);
    for (const row of rows) {
      expect(row.rowsecurity).toBe(true);
    }
  });

  it("enforces shared Postgres-backed rate limiting and resets cleanly", async () => {
    const key = `test:rl:${crypto.randomUUID()}`;
    testKeys.push(key);
    const limiter = new PersistentRateLimiter(2, 60);

    const r1 = await limiter.check(key);
    const r2 = await limiter.check(key);
    const r3 = await limiter.check(key);

    expect(r1.allowed).toBe(true);
    expect(r2.allowed).toBe(true);
    expect(r3.allowed).toBe(false);
    expect(r3.remaining).toBe(0);

    await limiter.reset(key);
    const r4 = await limiter.check(key);
    expect(r4.allowed).toBe(true);
  });

  it("records sanitized security audit logs and blocks non-admins from reading them", async () => {
    await AuditLogService.record({
      institutionId: instId,
      actorUserId: adminUser.id,
      actorRole: "admin",
      action: testAuditAction,
      resourceType: "user",
      resourceId: "usr_target",
      outcome: "SUCCESS",
      metadata: {
        email: "faculty@college.edu",
        password: "SHOULD_BE_REDACTED",
        sessionToken: "SHOULD_BE_REDACTED",
      },
    });

    const logs = await AuditLogService.listForInstitution(adminUser, {
      action: testAuditAction,
      limit: 10,
    });
    expect(logs.length).toBeGreaterThanOrEqual(1);
    const latest = logs[0]!;
    expect(latest.metadata["email"]).toBe("faculty@college.edu");
    expect(latest.metadata["password"]).toBeUndefined();
    expect(latest.metadata["sessionToken"]).toBeUndefined();

    await expect(
      AuditLogService.listForInstitution(studentUser, { action: testAuditAction }),
    ).rejects.toThrow();
  });

  it("rejects SVG/HTML payloads disguised as marketplace product photos", async () => {
    const svgBase64 = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    ).toString("base64");
    await expect(
      MarketplaceService.createListing(studentUser, {
        listingType: "FOR_SALE",
        title: "Arduino Uno Kit",
        description: "Complete sensor kit for lab project",
        priceCents: 50000,
        category: "hardware",
        condition: "good",
        imageBase64: svgBase64,
        imageFilename: "evil.svg",
      }),
    ).rejects.toThrow("Only valid PNG or JPEG images are allowed");
  });

  it("enforces password complexity for faculty provisioning", () => {
    const weak = provisionFacultySchema.safeParse({
      name: "Prof Weak",
      email: "weak@college.edu",
      password: "alllowercase",
    });
    expect(weak.success).toBe(false);

    const strong = provisionFacultySchema.safeParse({
      name: "Prof Strong",
      email: "strong@college.edu",
      password: "StrongPassword1",
    });
    expect(strong.success).toBe(true);
  });
});

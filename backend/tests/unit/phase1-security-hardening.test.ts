import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, vi, afterEach } from "vitest";
import { FileStorageService } from "../../src/integrations/fileStorage.service";
import { logger } from "../../src/config/logger";
import { RateLimiter } from "../../src/modules/security/rateLimiter";
import { submissionController } from "../../src/modules/submissions/submission.controller";
import type { ControllerRequest, ControllerResponse } from "../../src/modules/auth/auth.controller";
import type { User } from "@handover/shared";

/**
 * Builds a minimal synthetic ZIP buffer (Local Header + N Central Directory Headers + EOCD)
 * with controllable entry count, compressed size, and uncompressed size without allocating gigabytes.
 */
function buildSyntheticZip(
  entries: Array<{ name: string; compressedSize: number; uncompressedSize: number }>,
): Buffer {
  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);

  const cdParts: Buffer[] = [];
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, "utf8");
    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt32LE(e.compressedSize >>> 0, 20);
    cd.writeUInt32LE(e.uncompressedSize >>> 0, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    nameBuf.copy(cd, 46);
    cdParts.push(cd);
  }
  const cdBuf = Buffer.concat(cdParts);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length & 0xffff, 8);
  eocd.writeUInt16LE(entries.length & 0xffff, 10);
  eocd.writeUInt32LE(cdBuf.length >>> 0, 12);
  eocd.writeUInt32LE(localHeader.length >>> 0, 16);

  return Buffer.concat([localHeader, cdBuf, eocd]);
}

function createMockResponse() {
  const state: { statusCode: number; body: unknown } = { statusCode: 200, body: null };
  const res: ControllerResponse = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(payload) {
      state.body = payload;
    },
  };
  return { res, state };
}

describe("Phase 1 Security Hardening Unit Tests", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("FIX 2: FileStorageService.assertSafeZipArchive", () => {
    it("accepts a real valid DOCX archive", () => {
      const repoRoot = path.resolve(__dirname, "../../..");
      const docxPath = path.join(
        repoRoot,
        "node_modules",
        "mammoth",
        "test",
        "test-data",
        "single-paragraph.docx",
      );
      expect(fs.existsSync(docxPath)).toBe(true);
      const docxBuf = fs.readFileSync(docxPath);
      expect(() => FileStorageService.assertSafeZipArchive(docxBuf)).not.toThrow();
    });

    it("rejects a ZIP archive with more than 500 entries", () => {
      const entries = Array.from({ length: 505 }, (_, i) => ({
        name: `f${i}.txt`,
        compressedSize: 10,
        uncompressedSize: 10,
      }));
      const zip = buildSyntheticZip(entries);
      expect(() => FileStorageService.assertSafeZipArchive(zip)).toThrow(/500 entries limit/i);
    });

    it("rejects a ZIP archive whose declared uncompressed size exceeds 50 MB", () => {
      const zip = buildSyntheticZip([
        {
          name: "word/document.xml",
          compressedSize: 5 * 1024 * 1024,
          uncompressedSize: 60 * 1024 * 1024,
        },
      ]);
      expect(() => FileStorageService.assertSafeZipArchive(zip)).toThrow(/exceeds 50 MB limit/i);
    });

    it("rejects a ZIP archive with suspicious >100x compression ratio over 10 MB", () => {
      const zip = buildSyntheticZip([
        {
          name: "word/document.xml",
          compressedSize: 20 * 1024,
          uncompressedSize: 20 * 1024 * 1024,
        },
      ]);
      expect(() => FileStorageService.assertSafeZipArchive(zip)).toThrow(/compression ratio/i);
    });
  });

  describe("FIX 7: Case-insensitive sensitive log redaction", () => {
    it("redacts apiKey, creditCard, sessionToken, and nested secrets", () => {
      const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
      logger.info("Sensitive test event", {
        apiKey: "sk_live_secret_123",
        creditCard: "4111-1111-1111-1111",
        sessionToken: "sess_abc",
        csrfToken: "csrf_xyz",
        nested: {
          accessToken: "acc_999",
          refreshToken: "ref_888",
          safeField: "visible-value",
        },
      });

      expect(infoSpy).toHaveBeenCalledTimes(1);
      const rawLine = String(infoSpy.mock.calls[0]?.[0] || "");
      expect(rawLine).not.toContain("sk_live_secret_123");
      expect(rawLine).not.toContain("4111-1111-1111-1111");
      expect(rawLine).not.toContain("sess_abc");
      expect(rawLine).not.toContain("csrf_xyz");
      expect(rawLine).not.toContain("acc_999");
      expect(rawLine).not.toContain("ref_888");
      expect(rawLine).toContain("visible-value");

      const parsed = JSON.parse(rawLine) as { metadata: Record<string, unknown> };
      expect(parsed.metadata["apiKey"]).toBe("[REDACTED]");
      expect(parsed.metadata["creditCard"]).toBe("[REDACTED]");
      expect(parsed.metadata["sessionToken"]).toBe("[REDACTED]");
      expect(parsed.metadata["csrfToken"]).toBe("[REDACTED]");
      expect((parsed.metadata["nested"] as Record<string, unknown>)["accessToken"]).toBe(
        "[REDACTED]",
      );
      expect((parsed.metadata["nested"] as Record<string, unknown>)["refreshToken"]).toBe(
        "[REDACTED]",
      );
    });
  });

  describe("FIX 5: Bounded RateLimiter eviction", () => {
    it("evicts oldest/expired buckets and never exceeds maxBuckets", () => {
      const limiter = new RateLimiter(5, 60, 3);
      for (let i = 0; i < 10; i++) {
        const res = limiter.check(`client-${i}`);
        expect(res.allowed).toBe(true);
        expect(limiter.size).toBeLessThanOrEqual(3);
      }
      expect(limiter.size).toBe(3);
    });
  });

  describe("FIX 1: Preflight scan short-circuit and non-leaky student response", () => {
    const studentUser: User = {
      id: "usr_stu_1",
      institutionId: "inst-college-1",
      email: "student@example.edu",
      name: "Student One",
      role: "student",
      createdAt: new Date().toISOString(),
    };

    it("short-circuits with 400 on oversized >25MB preflight buffers before parsing", async () => {
      const dbMod = await import("../../src/modules/academic/db");
      vi.spyOn(dbMod.db, "getActiveStudentForUser").mockResolvedValue({
        id: "stud_1",
        userId: studentUser.id,
        institutionId: "inst-college-1",
        sectionId: "sec_1",
        name: "Student One",
        rollNumber: "CS01",
        email: studentUser.email,
        createdAt: new Date().toISOString(),
      });

      const oversizedBase64 = Buffer.alloc(25 * 1024 * 1024 + 16, 0x41).toString("base64");
      const req = {
        user: studentUser,
        body: {
          filename: "huge.txt",
          fileBase64: oversizedBase64,
        },
      } as unknown as ControllerRequest;
      const { res, state } = createMockResponse();

      await submissionController.preflightScan(req, res);
      expect(state.statusCode).toBe(400);
      expect((state.body as { error?: string }).error).toMatch(/25 MB/i);
    });
  });
});

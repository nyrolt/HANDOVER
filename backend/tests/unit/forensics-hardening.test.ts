import crypto from "node:crypto";
import fs from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { User } from "@handover/shared";
import { logger } from "../../src/config/logger";

const execFileMock = vi.fn();
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return {
    ...actual,
    execFile: (...args: unknown[]) => execFileMock(...args),
  };
});

import { FileStorageService } from "../../src/integrations/fileStorage.service";
import { PythonForensicsService } from "../../src/integrations/pythonForensics.service";
import { DocumentVerificationService } from "../../src/modules/submissions/documentVerification.service";
import { submissionController } from "../../src/modules/submissions/submission.controller";
import type { ControllerRequest, ControllerResponse } from "../../src/modules/auth/auth.controller";

function createMockRes() {
  const state: { statusCode: number; body: unknown } = { statusCode: 200, body: null };
  const res: ControllerResponse = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(data: unknown) {
      state.body = data;
    },
  };
  return { res, state };
}

const teacherUser: User = {
  id: "usr_teacher_1",
  institutionId: "inst_1",
  email: "teacher@college.edu",
  name: "Prof Test",
  role: "teacher",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const stubForensicsResult = {
  success: true,
  fileName: "stub.pdf",
  fileSizeBytes: 100,
  fileSizeHuman: "100 B",
  sha256: "a".repeat(64),
  entropy: 3.0,
  riskScore: 0,
  badgeLevel: "ok",
  verdict: "Original / Clean",
  editPrediction: {
    isEdited: false,
    prediction: "ORIGINAL" as const,
    confidence: 90,
    summary: "Stubbed clean",
    author: "Unknown",
    lastModifiedBy: "Unknown",
    authorMismatch: false,
    revisionCount: 1,
    totalEditingTimeMinutes: null,
    editIndicators: [],
  },
  inspectedAt: "2026-01-01T00:00:00.000Z",
  signals: [],
  automatedAiIndicators: [],
  warnings: [],
  metadata: {},
};

describe("Forensics Hardening Unit Tests (offline, mocked)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    execFileMock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("Item 1: Gate forensics calls on magic-byte, format, size, and integrity checks", () => {
    it("preflightScan skips PythonForensicsService when magic-byte or format checks fail and marks check skipped", async () => {
      const scanSpy = vi
        .spyOn(PythonForensicsService, "scanBuffer")
        .mockResolvedValue(stubForensicsResult);
      const { res, state } = createMockRes();
      // Executable-looking binary disguised with .exe (unsupported format + invalid magic bytes)
      const bogusBuf = Buffer.from("MZ" + "X".repeat(120) + "\u0000\u0001\u0002\u0003\u0004\u0005");

      await submissionController.preflightScan(
        {
          user: teacherUser,
          body: {
            filename: "payload.exe",
            fileBase64: bogusBuf.toString("base64"),
          },
        } as ControllerRequest,
        res,
      );

      expect(state.statusCode).toBe(200);
      expect(scanSpy).not.toHaveBeenCalled();

      const body = state.body as {
        success: boolean;
        data: {
          scanResult: {
            status: string;
            checks: {
              integrity: { passed: boolean };
              format: { passed: boolean };
              forensics: { passed: boolean; message: string; label: string };
            };
          };
        };
      };
      expect(body.success).toBe(true);
      expect(body.data.scanResult.checks.format.passed).toBe(false);
      expect(body.data.scanResult.checks.integrity.passed).toBe(false);
      expect(body.data.scanResult.checks.forensics.passed).toBe(false);
      expect(body.data.scanResult.checks.forensics.message.toLowerCase()).toContain("skipped");
    });

    it("evaluateSubmission skips PythonForensicsService when magic-byte check fails and marks check skipped", async () => {
      const badBuf = Buffer.from("<html><script>alert(1)</script></html>" + " ".repeat(80));
      const checksum = crypto.createHash("sha256").update(badBuf).digest("hex");

      vi.spyOn(FileStorageService, "readFile").mockResolvedValue(badBuf);
      vi.spyOn(FileStorageService, "validateMagicBytes").mockReturnValue({
        valid: false,
        detectedMime: "application/octet-stream",
      });
      const scanBufSpy = vi
        .spyOn(PythonForensicsService, "scanBuffer")
        .mockResolvedValue(stubForensicsResult);
      const scanFileSpy = vi
        .spyOn(PythonForensicsService, "scanFile")
        .mockResolvedValue(stubForensicsResult);

      const evaluation = await DocumentVerificationService.evaluateSubmission(
        {
          id: "sub_gate_1",
          studentId: "stud_1",
          studentName: "Student One",
          storagePath: "submissions/bad.pdf",
          originalFilename: "bad.pdf",
          fileMimeType: "application/pdf",
          fileSize: badBuf.length,
          checksumSha256: checksum,
          submittedAt: new Date().toISOString(),
        },
        {
          title: "Lab 1",
          allowedFormats: ["pdf"],
        },
        [],
      );

      expect(scanBufSpy).not.toHaveBeenCalled();
      expect(scanFileSpy).not.toHaveBeenCalled();
      expect(evaluation.status).toBe("Invalid File");
      const forensicsCheck = evaluation.checks.find((c) =>
        c.name.includes("Deep Forensics & Edit Prediction"),
      );
      expect(forensicsCheck).toBeDefined();
      expect(forensicsCheck?.passed).toBe(false);
      expect(forensicsCheck?.details.toLowerCase()).toContain("skipped");
    });
  });

  describe("Item 2: Strict Zod validation of forensics engine JSON response", () => {
    const validPayload = {
      success: true,
      fileName: "report.pdf",
      fileSizeBytes: 120,
      fileSizeHuman: "120 B",
      sha256: "a".repeat(64),
      entropy: 4.1,
      riskScore: 15,
      badgeLevel: "ok",
      verdict: "Original / Clean",
      editPrediction: {
        isEdited: false,
        prediction: "ORIGINAL",
        confidence: 92,
        summary: "Verified original.",
        author: "Student",
        lastModifiedBy: "Student",
        authorMismatch: false,
        revisionCount: 1,
        totalEditingTimeMinutes: 5,
        editIndicators: [],
      },
      inspectedAt: "2026-01-01T00:00:00.000Z",
      signals: [],
      automatedAiIndicators: [],
      warnings: [],
      metadata: {},
    };

    it("fails closed when engine returns HTTP 200 with success: false", async () => {
      vi.spyOn(PythonForensicsService, "hasLocalDecryptionKey").mockReturnValue(false);
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ ...validPayload, success: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

      const res = await PythonForensicsService.scanBuffer(Buffer.from("%PDF-1.4 test"), "doc.pdf");
      expect(res.success).toBe(false);
      expect(res.verdict).not.toBe("Original / Clean");
    });

    it("fails closed when riskScore or confidence is out of 0..100 bounds or fields are malformed", async () => {
      vi.spyOn(PythonForensicsService, "hasLocalDecryptionKey").mockReturnValue(false);
      vi.spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ ...validPayload, riskScore: 250 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              ...validPayload,
              editPrediction: { ...validPayload.editPrediction, confidence: -5 },
            }),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            },
          ),
        );

      const badRisk = await PythonForensicsService.scanBuffer(
        Buffer.from("%PDF-1.4 test"),
        "doc.pdf",
      );
      expect(badRisk.success).toBe(false);

      const badConf = await PythonForensicsService.scanBuffer(
        Buffer.from("%PDF-1.4 test"),
        "doc.pdf",
      );
      expect(badConf.success).toBe(false);
    });

    it("accepts a valid schema-compliant response with success: true", async () => {
      vi.spyOn(PythonForensicsService, "hasLocalDecryptionKey").mockReturnValue(false);
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify(validPayload), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

      const ok = await PythonForensicsService.scanBuffer(Buffer.from("%PDF-1.4 test"), "doc.pdf");
      expect(ok.success).toBe(true);
      expect(ok.riskScore).toBe(15);
      expect(ok.editPrediction.confidence).toBe(92);
    });

    it("accepts a realistic engine payload without a success field and normalizes success: true", async () => {
      vi.spyOn(PythonForensicsService, "hasLocalDecryptionKey").mockReturnValue(false);
      const realisticEnginePayload = {
        fileName: "homework.docx",
        fileSizeBytes: 12773,
        fileSizeHuman: "12.5 KB",
        sha256: "b".repeat(64),
        entropy: 5.2,
        riskScore: 22,
        badgeLevel: "ok",
        verdict: "Original / Clean",
        editPrediction: {
          isEdited: false,
          prediction: "ORIGINAL",
          confidence: 95,
          summary: "No editing anomalies identified.",
          author: "Student Name",
          lastModifiedBy: "Student Name",
          authorMismatch: false,
          revisionCount: 1,
          totalEditingTimeMinutes: 12,
          editIndicators: [],
        },
        inspectedAt: "2026-12-19T16:00:00.000Z",
        signals: [
          {
            category: "Metadata",
            signal: "Single author",
            points: 0,
            detail: "Creator matches lastModifiedBy",
          },
        ],
        automatedAiIndicators: [],
        warnings: [],
        metadata: { core: { creator: "Student Name" } },
      };

      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify(realisticEnginePayload), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

      const res = await PythonForensicsService.scanBuffer(
        Buffer.from("%PDF-1.4 test"),
        "homework.docx",
      );
      expect(res.success).toBe(true);
      expect(res.riskScore).toBe(22);
      expect(res.editPrediction.confidence).toBe(95);
      expect(res.signals[0]?.details).toBe("Creator matches lastModifiedBy");
    });

    it("fails closed on malformed JSON response from engine", async () => {
      vi.spyOn(PythonForensicsService, "hasLocalDecryptionKey").mockReturnValue(false);
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response("{not valid json", {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

      const res = await PythonForensicsService.scanBuffer(Buffer.from("%PDF-1.4 test"), "doc.pdf");
      expect(res.success).toBe(false);
      expect(res.verdict).not.toBe("Original / Clean");
    });
  });

  describe("Item 3: Log detailed errors/stderr server-side only; generic messages to callers", () => {
    it("does not leak paths, stderr, or Python tracebacks in returned result when CLI fails", async () => {
      const prevUrl = process.env["TEACHER_SCAN_URL"];
      const prevNodeEnv = process.env["NODE_ENV"];
      process.env["TEACHER_SCAN_URL"] = "http://127.0.0.1:8000";
      process.env["NODE_ENV"] = "test";

      try {
        vi.spyOn(PythonForensicsService, "hasLocalDecryptionKey").mockReturnValue(true);
        const connErr = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:8000"), {
          cause: { code: "ECONNREFUSED" },
        });
        vi.spyOn(globalThis, "fetch").mockRejectedValue(connErr);
        vi.spyOn(fs, "existsSync").mockReturnValue(true);
        vi.spyOn(fs.promises, "mkdir").mockResolvedValue(undefined);
        vi.spyOn(fs.promises, "writeFile").mockResolvedValue(undefined);
        vi.spyOn(fs.promises, "unlink").mockResolvedValue(undefined);
        const logErrorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});

        execFileMock.mockImplementation(
          (
            _exe: string,
            _args: string[],
            _opts: unknown,
            cb: (err: Error | null, stdout: string, stderr: string) => void,
          ) => {
            cb(
              new Error("Command failed: C:\\secret\\venv\\python.exe C:\\app\\forensics\\app.py"),
              "",
              'Traceback (most recent call last):\n  File "C:\\Users\\admin\\forensics\\app.py.enc", line 42\nRuntimeError: secret detail',
            );
          },
        );

        const res = await PythonForensicsService.scanBuffer(
          Buffer.from("%PDF-1.4 test"),
          "doc.pdf",
        );
        expect(res.success).toBe(false);
        expect(res.error).toBe("Forensics inspection failed");
        expect(res.warnings).toEqual(["Forensics inspection failed"]);
        const serialized = JSON.stringify(res);
        expect(serialized).not.toContain("Traceback");
        expect(serialized).not.toContain("app.py");
        expect(serialized).not.toContain("C:\\");
        expect(logErrorSpy).toHaveBeenCalled();
      } finally {
        if (prevUrl === undefined) delete process.env["TEACHER_SCAN_URL"];
        else process.env["TEACHER_SCAN_URL"] = prevUrl;
        if (prevNodeEnv === undefined) delete process.env["NODE_ENV"];
        else process.env["NODE_ENV"] = prevNodeEnv;
      }
    });

    it("does not leak forensics.error into evaluateSubmission verification check details", async () => {
      const validPdf = Buffer.from("%PDF-1.4\n" + "A".repeat(120) + "\n%%EOF");
      const checksum = crypto.createHash("sha256").update(validPdf).digest("hex");

      vi.spyOn(FileStorageService, "readFile").mockResolvedValue(validPdf);
      vi.spyOn(FileStorageService, "validateMagicBytes").mockReturnValue({
        valid: true,
        detectedMime: "application/pdf",
      });
      vi.spyOn(PythonForensicsService, "scanBuffer").mockResolvedValue({
        ...stubForensicsResult,
        success: false,
        error: "Traceback: C:\\internal\\secret\\app.py line 99",
        warnings: ["Traceback: C:\\internal\\secret\\app.py"],
      });

      const evaluation = await DocumentVerificationService.evaluateSubmission(
        {
          id: "sub_err_1",
          studentId: "stud_1",
          studentName: "Student One",
          storagePath: "submissions/ok.pdf",
          originalFilename: "ok.pdf",
          fileMimeType: "application/pdf",
          fileSize: validPdf.length,
          checksumSha256: checksum,
          submittedAt: new Date().toISOString(),
        },
        { title: "Lab 1", allowedFormats: ["pdf"] },
        [],
      );

      const forensicsCheck = evaluation.checks.find((c) =>
        c.name.includes("Deep Forensics & Edit Prediction"),
      );
      expect(forensicsCheck).toBeDefined();
      expect(forensicsCheck?.details).not.toContain("Traceback");
      expect(forensicsCheck?.details).not.toContain("C:\\internal");
    });
  });

  describe("Item 4: Enforce redirect: error and ignore ALLOW_INSECURE_REMOTE_FORENSICS in production", () => {
    it("passes redirect: error to fetch when calling /api/inspect", async () => {
      const prevUrl = process.env["TEACHER_SCAN_URL"];
      process.env["TEACHER_SCAN_URL"] = "http://127.0.0.1:8000";

      try {
        vi.spyOn(PythonForensicsService, "hasLocalDecryptionKey").mockReturnValue(false);
        const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
          new Response(JSON.stringify(stubForensicsResult), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );

        await PythonForensicsService.scanBuffer(Buffer.from("%PDF-1.4 test"), "doc.pdf");
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        const init = fetchSpy.mock.calls[0]?.[1];
        expect(init?.redirect).toBe("error");
      } finally {
        if (prevUrl === undefined) delete process.env["TEACHER_SCAN_URL"];
        else process.env["TEACHER_SCAN_URL"] = prevUrl;
      }
    });

    it("rejects remote HTTP URL in production even when ALLOW_INSECURE_REMOTE_FORENSICS=true", async () => {
      const prevUrl = process.env["TEACHER_SCAN_URL"];
      const prevNodeEnv = process.env["NODE_ENV"];
      const prevInsecure = process.env["ALLOW_INSECURE_REMOTE_FORENSICS"];
      const prevToken = process.env["TEACHER_SCAN_INTERNAL_TOKEN"];
      process.env["TEACHER_SCAN_URL"] = "http://forensics.owner.example";
      process.env["NODE_ENV"] = "production";
      process.env["ALLOW_INSECURE_REMOTE_FORENSICS"] = "true";
      process.env["TEACHER_SCAN_INTERNAL_TOKEN"] = "a".repeat(32);

      try {
        const fetchSpy = vi.spyOn(globalThis, "fetch");
        const res = await PythonForensicsService.scanBuffer(
          Buffer.from("%PDF-1.4 test"),
          "doc.pdf",
        );
        expect(res.success).toBe(false);
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        if (prevUrl === undefined) delete process.env["TEACHER_SCAN_URL"];
        else process.env["TEACHER_SCAN_URL"] = prevUrl;
        if (prevNodeEnv === undefined) delete process.env["NODE_ENV"];
        else process.env["NODE_ENV"] = prevNodeEnv;
        if (prevInsecure === undefined) delete process.env["ALLOW_INSECURE_REMOTE_FORENSICS"];
        else process.env["ALLOW_INSECURE_REMOTE_FORENSICS"] = prevInsecure;
        if (prevToken === undefined) delete process.env["TEACHER_SCAN_INTERNAL_TOKEN"];
        else process.env["TEACHER_SCAN_INTERNAL_TOKEN"] = prevToken;
      }
    });
  });

  describe("Item 5: Sanitize filename before FormData.append", () => {
    it("sanitizes path traversal and control characters before sending multipart upload", async () => {
      const prevUrl = process.env["TEACHER_SCAN_URL"];
      process.env["TEACHER_SCAN_URL"] = "http://127.0.0.1:8000";

      try {
        vi.spyOn(PythonForensicsService, "hasLocalDecryptionKey").mockReturnValue(false);
        const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
          new Response(JSON.stringify(stubForensicsResult), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );

        const dirtyName = "../../etc/my report\r\n;evil.pdf";
        await PythonForensicsService.scanBuffer(Buffer.from("%PDF-1.4 test"), dirtyName);

        expect(fetchSpy).toHaveBeenCalledTimes(1);
        const form = fetchSpy.mock.calls[0]?.[1]?.body as FormData;
        const uploaded = form.get("file") as File;
        expect(uploaded.name).toBe(FileStorageService.sanitizeFilename(dirtyName));
        expect(uploaded.name).not.toContain("..");
        expect(uploaded.name).not.toContain("/");
        expect(uploaded.name).not.toContain("\r");
      } finally {
        if (prevUrl === undefined) delete process.env["TEACHER_SCAN_URL"];
        else process.env["TEACHER_SCAN_URL"] = prevUrl;
      }
    });
  });

  describe("Item 7: Pass environment allowlist to Python child process", () => {
    it("strips backend secrets (DATABASE_URL, SUPABASE_SERVICE_ROLE_KEY) from execFile env and sets PYTHONNOUSERSITE=1", async () => {
      const prevUrl = process.env["TEACHER_SCAN_URL"];
      const prevNodeEnv = process.env["NODE_ENV"];
      const prevDb = process.env["DATABASE_URL"];
      const prevSupa = process.env["SUPABASE_SERVICE_ROLE_KEY"];
      const prevVault = process.env["VAULT_ENCRYPTION_KEY"];
      const prevHost = process.env["TEACHER_SCAN_HOST"];

      process.env["TEACHER_SCAN_URL"] = "http://127.0.0.1:8000";
      process.env["NODE_ENV"] = "test";
      process.env["DATABASE_URL"] = "postgresql://user:supersecret@db.example:5432/app";
      process.env["SUPABASE_SERVICE_ROLE_KEY"] = "sb_secret_do_not_pass";
      process.env["VAULT_ENCRYPTION_KEY"] = "vault_secret_do_not_pass";
      process.env["TEACHER_SCAN_HOST"] = "127.0.0.1";

      try {
        vi.spyOn(PythonForensicsService, "hasLocalDecryptionKey").mockReturnValue(true);
        const connErr = Object.assign(new Error("connect ECONNREFUSED"), {
          cause: { code: "ECONNREFUSED" },
        });
        vi.spyOn(globalThis, "fetch").mockRejectedValue(connErr);
        vi.spyOn(fs, "existsSync").mockReturnValue(true);
        vi.spyOn(fs.promises, "mkdir").mockResolvedValue(undefined);
        vi.spyOn(fs.promises, "writeFile").mockResolvedValue(undefined);
        vi.spyOn(fs.promises, "unlink").mockResolvedValue(undefined);

        let capturedEnv: Record<string, string | undefined> | undefined;
        execFileMock.mockImplementation(
          (
            _exe: string,
            _args: string[],
            opts: { env?: Record<string, string | undefined> },
            cb: (err: Error | null, stdout: string, stderr: string) => void,
          ) => {
            capturedEnv = opts?.env;
            cb(null, JSON.stringify(stubForensicsResult), "");
          },
        );

        const res = await PythonForensicsService.scanBuffer(
          Buffer.from("%PDF-1.4 test"),
          "doc.pdf",
        );
        expect(res.success).toBe(true);
        expect(capturedEnv).toBeDefined();
        expect(capturedEnv?.["PYTHONNOUSERSITE"]).toBe("1");
        expect(capturedEnv?.["TEACHER_SCAN_HOST"]).toBe("127.0.0.1");
        expect(capturedEnv?.["DATABASE_URL"]).toBeUndefined();
        expect(capturedEnv?.["SUPABASE_SERVICE_ROLE_KEY"]).toBeUndefined();
        expect(capturedEnv?.["VAULT_ENCRYPTION_KEY"]).toBeUndefined();
      } finally {
        if (prevUrl === undefined) delete process.env["TEACHER_SCAN_URL"];
        else process.env["TEACHER_SCAN_URL"] = prevUrl;
        if (prevNodeEnv === undefined) delete process.env["NODE_ENV"];
        else process.env["NODE_ENV"] = prevNodeEnv;
        if (prevDb === undefined) delete process.env["DATABASE_URL"];
        else process.env["DATABASE_URL"] = prevDb;
        if (prevSupa === undefined) delete process.env["SUPABASE_SERVICE_ROLE_KEY"];
        else process.env["SUPABASE_SERVICE_ROLE_KEY"] = prevSupa;
        if (prevVault === undefined) delete process.env["VAULT_ENCRYPTION_KEY"];
        else process.env["VAULT_ENCRYPTION_KEY"] = prevVault;
        if (prevHost === undefined) delete process.env["TEACHER_SCAN_HOST"];
        else process.env["TEACHER_SCAN_HOST"] = prevHost;
      }
    });
  });

  describe("Item 10: Size, timeout, response cap, CLI fallback restrictions, and concurrency cap", () => {
    it("rejects buffers larger than 25 MB inside scanBuffer without calling fetch or CLI", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify(stubForensicsResult), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
      const oversized = Buffer.alloc(25 * 1024 * 1024 + 1, 0x41);
      const res = await PythonForensicsService.scanBuffer(oversized, "huge.pdf");
      expect(res.success).toBe(false);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(execFileMock).not.toHaveBeenCalled();
    });

    it("caps TEACHER_SCAN_TIMEOUT_MS at 60000 ms", async () => {
      const prevTimeout = process.env["TEACHER_SCAN_TIMEOUT_MS"];
      const prevUrl = process.env["TEACHER_SCAN_URL"];
      const prevNodeEnv = process.env["NODE_ENV"];
      process.env["TEACHER_SCAN_TIMEOUT_MS"] = "300000";
      process.env["TEACHER_SCAN_URL"] = "http://127.0.0.1:8000";
      process.env["NODE_ENV"] = "test";

      try {
        vi.spyOn(PythonForensicsService, "hasLocalDecryptionKey").mockReturnValue(true);
        const connErr = Object.assign(new Error("connect ECONNREFUSED"), {
          cause: { code: "ECONNREFUSED" },
        });
        vi.spyOn(globalThis, "fetch").mockRejectedValue(connErr);
        vi.spyOn(fs, "existsSync").mockReturnValue(true);
        vi.spyOn(fs.promises, "mkdir").mockResolvedValue(undefined);
        vi.spyOn(fs.promises, "writeFile").mockResolvedValue(undefined);
        vi.spyOn(fs.promises, "unlink").mockResolvedValue(undefined);

        let capturedTimeout = 0;
        execFileMock.mockImplementation(
          (
            _exe: string,
            _args: string[],
            opts: { timeout?: number },
            cb: (err: Error | null, stdout: string, stderr: string) => void,
          ) => {
            capturedTimeout = opts.timeout ?? 0;
            cb(null, JSON.stringify(stubForensicsResult), "");
          },
        );

        await PythonForensicsService.scanBuffer(Buffer.from("%PDF-1.4 test"), "doc.pdf");
        expect(capturedTimeout).toBe(60_000);
      } finally {
        if (prevTimeout === undefined) delete process.env["TEACHER_SCAN_TIMEOUT_MS"];
        else process.env["TEACHER_SCAN_TIMEOUT_MS"] = prevTimeout;
        if (prevUrl === undefined) delete process.env["TEACHER_SCAN_URL"];
        else process.env["TEACHER_SCAN_URL"] = prevUrl;
        if (prevNodeEnv === undefined) delete process.env["NODE_ENV"];
        else process.env["NODE_ENV"] = prevNodeEnv;
      }
    });

    it("rejects HTTP response bodies over 2 MB before JSON.parse and does not fall back to CLI", async () => {
      const prevUrl = process.env["TEACHER_SCAN_URL"];
      process.env["TEACHER_SCAN_URL"] = "http://127.0.0.1:8000";

      try {
        vi.spyOn(PythonForensicsService, "hasLocalDecryptionKey").mockReturnValue(true);
        const hugeBody = "x".repeat(2 * 1024 * 1024 + 128);
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
          new Response(hugeBody, {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
        const jsonParseSpy = vi.spyOn(JSON, "parse");

        const res = await PythonForensicsService.scanBuffer(
          Buffer.from("%PDF-1.4 test"),
          "doc.pdf",
        );
        expect(res.success).toBe(false);
        expect(jsonParseSpy).not.toHaveBeenCalled();
        expect(execFileMock).not.toHaveBeenCalled();
      } finally {
        if (prevUrl === undefined) delete process.env["TEACHER_SCAN_URL"];
        else process.env["TEACHER_SCAN_URL"] = prevUrl;
      }
    });

    it("never falls back to local CLI on HTTP 4xx, HTTP 5xx, or AbortError timeout", async () => {
      const prevUrl = process.env["TEACHER_SCAN_URL"];
      const prevNodeEnv = process.env["NODE_ENV"];
      process.env["TEACHER_SCAN_URL"] = "http://127.0.0.1:8000";
      process.env["NODE_ENV"] = "test";

      try {
        vi.spyOn(PythonForensicsService, "hasLocalDecryptionKey").mockReturnValue(true);
        const abortErr = Object.assign(new Error("The operation was aborted"), {
          name: "AbortError",
        });
        vi.spyOn(globalThis, "fetch")
          .mockResolvedValueOnce(new Response("Bad Request", { status: 400 }))
          .mockResolvedValueOnce(new Response("Internal Error", { status: 500 }))
          .mockRejectedValueOnce(abortErr);

        const r400 = await PythonForensicsService.scanBuffer(Buffer.from("%PDF-1.4 a"), "a.pdf");
        const r500 = await PythonForensicsService.scanBuffer(Buffer.from("%PDF-1.4 b"), "b.pdf");
        const rTimeout = await PythonForensicsService.scanBuffer(
          Buffer.from("%PDF-1.4 c"),
          "c.pdf",
        );

        expect(r400.success).toBe(false);
        expect(r500.success).toBe(false);
        expect(rTimeout.success).toBe(false);
        expect(execFileMock).not.toHaveBeenCalled();
      } finally {
        if (prevUrl === undefined) delete process.env["TEACHER_SCAN_URL"];
        else process.env["TEACHER_SCAN_URL"] = prevUrl;
        if (prevNodeEnv === undefined) delete process.env["NODE_ENV"];
        else process.env["NODE_ENV"] = prevNodeEnv;
      }
    });

    it("caps concurrent local CLI executions at 2", async () => {
      const prevUrl = process.env["TEACHER_SCAN_URL"];
      const prevNodeEnv = process.env["NODE_ENV"];
      process.env["TEACHER_SCAN_URL"] = "http://127.0.0.1:8000";
      process.env["NODE_ENV"] = "test";

      try {
        vi.spyOn(PythonForensicsService, "hasLocalDecryptionKey").mockReturnValue(true);
        const connErr = Object.assign(new Error("connect ECONNREFUSED"), {
          cause: { code: "ECONNREFUSED" },
        });
        vi.spyOn(globalThis, "fetch").mockRejectedValue(connErr);
        vi.spyOn(fs, "existsSync").mockReturnValue(true);
        vi.spyOn(fs.promises, "mkdir").mockResolvedValue(undefined);
        vi.spyOn(fs.promises, "writeFile").mockResolvedValue(undefined);
        vi.spyOn(fs.promises, "unlink").mockResolvedValue(undefined);

        let active = 0;
        let maxObserved = 0;
        execFileMock.mockImplementation(
          (
            _exe: string,
            _args: string[],
            _opts: unknown,
            cb: (err: Error | null, stdout: string, stderr: string) => void,
          ) => {
            active++;
            maxObserved = Math.max(maxObserved, active);
            setTimeout(() => {
              active--;
              cb(null, JSON.stringify(stubForensicsResult), "");
            }, 25);
          },
        );

        const results = await Promise.all([
          PythonForensicsService.scanBuffer(Buffer.from("%PDF-1.4 1"), "1.pdf"),
          PythonForensicsService.scanBuffer(Buffer.from("%PDF-1.4 2"), "2.pdf"),
          PythonForensicsService.scanBuffer(Buffer.from("%PDF-1.4 3"), "3.pdf"),
          PythonForensicsService.scanBuffer(Buffer.from("%PDF-1.4 4"), "4.pdf"),
        ]);

        expect(results.every((r) => r.success)).toBe(true);
        expect(execFileMock).toHaveBeenCalledTimes(4);
        expect(maxObserved).toBeLessThanOrEqual(2);
      } finally {
        if (prevUrl === undefined) delete process.env["TEACHER_SCAN_URL"];
        else process.env["TEACHER_SCAN_URL"] = prevUrl;
        if (prevNodeEnv === undefined) delete process.env["NODE_ENV"];
        else process.env["NODE_ENV"] = prevNodeEnv;
      }
    });
  });
});

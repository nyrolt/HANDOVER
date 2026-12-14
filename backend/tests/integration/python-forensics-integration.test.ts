import { describe, it, expect } from "vitest";
import path from "path";
import fs from "fs";
import { PythonForensicsService } from "../../src/integrations/pythonForensics.service";
import { DocumentVerificationService } from "../../src/modules/submissions/documentVerification.service";

describe("Teacher Scan Python Forensics & Edit Prediction Integration", () => {
  const repoRoot = path.resolve(__dirname, "../../..");
  const sampleDocxPath =
    [
      path.join(repoRoot, "node_modules", "mammoth", "test", "test-data", "single-paragraph.docx"),
      path.join(
        repoRoot,
        "backend",
        "node_modules",
        "mammoth",
        "test",
        "test-data",
        "single-paragraph.docx",
      ),
    ].find((p) => fs.existsSync(p)) || "";

  it("should scan a real Word (.docx) file and predict whether it was edited", async () => {
    expect(fs.existsSync(sampleDocxPath)).toBe(true);

    const result = await PythonForensicsService.scanFile(sampleDocxPath, "single-paragraph.docx");

    expect(result.success).toBe(true);
    expect(result.fileName).toBe("single-paragraph.docx");
    expect(result.fileSizeBytes).toBeGreaterThan(0);
    expect(result.sha256).toBeDefined();

    // Verify edit prediction
    expect(result.editPrediction).toBeDefined();
    expect(["EDITED", "ORIGINAL"]).toContain(result.editPrediction.prediction);
    expect(typeof result.editPrediction.isEdited).toBe("boolean");
    expect(result.editPrediction.confidence).toBeGreaterThanOrEqual(50);
    expect(result.editPrediction.author).toBe("Michael Williamson");
    expect(result.editPrediction.lastModifiedBy).toBe("Michael Williamson");
    expect(result.editPrediction.revisionCount).toBe(2);
    expect(result.editPrediction.summary).toContain("edited");
  });

  it("should scan an in-memory buffer via scanBuffer", async () => {
    const fileBuffer = await fs.promises.readFile(sampleDocxPath);
    const result = await PythonForensicsService.scanBuffer(fileBuffer, "buffer-test.docx");

    expect(result.success).toBe(true);
    expect(result.fileName).toBe("buffer-test.docx");
    expect(result.editPrediction.author).toBe("Michael Williamson");
  });

  it("should neutralize path traversal in scanBuffer filenames", async () => {
    const fileBuffer = await fs.promises.readFile(sampleDocxPath);
    const result = await PythonForensicsService.scanBuffer(
      fileBuffer,
      "../../../outside/../../evil.docx",
    );

    expect(result.success).toBe(true);
    expect(result.editPrediction.author).toBe("Michael Williamson");
  });

  it("should include Teacher Scan forensics in DocumentVerificationService.evaluateSubmission", async () => {
    const evaluation = await DocumentVerificationService.evaluateSubmission(
      {
        id: "sub_test_forensics",
        studentId: "stud_1",
        studentName: "Michael Williamson",
        storagePath: sampleDocxPath,
        originalFilename: "single-paragraph.docx",
        fileMimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        fileSize: 12773,
        checksumSha256: "7d89bf44b4d6940234efb6973d24706c881aa875bb794bfbe54efd92f9c6cf3e",
        submittedAt: new Date().toISOString(),
      },
      {
        title: "Coursework 1",
        allowedFormats: ["docx", "pdf"],
      },
      [],
    );

    expect(evaluation).toBeDefined();
    expect(evaluation.forensics).toBeDefined();
    expect(evaluation.editPrediction).toBeDefined();
    expect(evaluation.editPrediction?.author).toBe("Michael Williamson");

    const forensicsCheck = evaluation.checks.find((c) =>
      c.name.includes("Deep Forensics & Edit Prediction"),
    );
    expect(forensicsCheck).toBeDefined();
    expect(forensicsCheck?.passed).toBe(true);
  });

  it("enforces token auth (200/401) and 25MB limit (413) on Teacher Scan HTTP /api/inspect", async () => {
    const { spawn } = await import("node:child_process");
    const net = await import("node:net");
    const crypto = await import("node:crypto");

    const port = await new Promise<number>((resolve, reject) => {
      const srv = net.createServer();
      srv.listen(0, "127.0.0.1", () => {
        const addr = srv.address();
        const p = typeof addr === "object" && addr ? addr.port : 0;
        srv.close(() => resolve(p));
      });
      srv.on("error", reject);
    });

    const testToken = crypto.randomBytes(16).toString("hex");
    const appScript = path.resolve(__dirname, "../../../forensics/app.py");
    const venvPy = path.resolve(__dirname, "../../../forensics/.venv/Scripts/python.exe");
    const pyExe = fs.existsSync(venvPy) ? venvPy : "python";
    const proc = spawn(pyExe, [appScript], {
      env: {
        ...process.env,
        TEACHER_SCAN_PORT: String(port),
        TEACHER_SCAN_INTERNAL_TOKEN: testToken,
      },
      stdio: "ignore",
    });

    try {
      let ready = false;
      for (let i = 0; i < 25; i++) {
        try {
          const ping = await fetch(`http://127.0.0.1:${port}/health`);
          if (ping.ok) {
            ready = true;
            break;
          }
        } catch {
          // wait for uvicorn
        }
        await new Promise((r) => setTimeout(r, 300));
      }
      expect(ready).toBe(true);

      const sampleBytes = await fs.promises.readFile(sampleDocxPath);

      const fdMissing = new FormData();
      fdMissing.append("file", new Blob([sampleBytes]), "sample.docx");
      const resMissing = await fetch(`http://127.0.0.1:${port}/api/inspect`, {
        method: "POST",
        body: fdMissing,
      });
      expect(resMissing.status).toBe(401);

      const fdWrong = new FormData();
      fdWrong.append("file", new Blob([sampleBytes]), "sample.docx");
      const resWrong = await fetch(`http://127.0.0.1:${port}/api/inspect`, {
        method: "POST",
        headers: { "X-Teacher-Scan-Token": "wrong-token" },
        body: fdWrong,
      });
      expect(resWrong.status).toBe(401);

      const fdValid = new FormData();
      fdValid.append("file", new Blob([sampleBytes]), "sample.docx");
      const resValid = await fetch(`http://127.0.0.1:${port}/api/inspect`, {
        method: "POST",
        headers: { "X-Teacher-Scan-Token": testToken },
        body: fdValid,
      });
      expect(resValid.status).toBe(200);

      const oversized = Buffer.alloc(25 * 1024 * 1024 + 64, 0x41);
      const fdBig = new FormData();
      fdBig.append("file", new Blob([oversized]), "big.txt");
      const resBig = await fetch(`http://127.0.0.1:${port}/api/inspect`, {
        method: "POST",
        headers: { "X-Teacher-Scan-Token": testToken },
        body: fdBig,
      });
      expect(resBig.status).toBe(413);

      // Verify all supported formats (PDF, TXT, PNG, JPG, DOCX, ZIP) return 200 (regression for NameError: ext)
      const validPdf = Buffer.from(
        "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
      );
      const validTxt = Buffer.from("Handover forensics engine plain-text integration test.\n");
      // 1x1 transparent PNG
      const validPng = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      );
      // 1x1 white JPEG
      const validJpg = Buffer.from(
        "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
        "base64",
      );
      // Minimal valid ZIP containing hello.txt ("hi")
      const validZip = Buffer.from(
        "UEsDBBQAAAAIAKq6YloAAAAAAAAAAAAAAAAJAAAAaGVsbG8udHh0y8gEAAoAUEsBAhQAFAAAAAgAqrpiWgAAAAAAAAAAAAAAAAkAAAAAAAAAAAAAAAAAAAAAAABoZWxsby50eHRQSwUGAAAAAAEAAQA3AAAALAAAAAAA",
        "base64",
      );

      const formatCases: Array<{ name: string; buf: Buffer }> = [
        { name: "sample.pdf", buf: validPdf },
        { name: "notes.txt", buf: validTxt },
        { name: "diagram.png", buf: validPng },
        { name: "photo.jpg", buf: validJpg },
        { name: "report.docx", buf: sampleBytes },
        { name: "archive.zip", buf: validZip },
      ];

      for (const tc of formatCases) {
        const fd = new FormData();
        fd.append("file", new Blob([new Uint8Array(tc.buf)]), tc.name);
        const r = await fetch(`http://127.0.0.1:${port}/api/inspect`, {
          method: "POST",
          headers: { "X-Teacher-Scan-Token": testToken },
          body: fd,
        });
        expect(r.status, `Expected 200 for ${tc.name}`).toBe(200);
        const body = (await r.json()) as { fileName?: string; sha256?: string };
        expect(body.fileName).toBe(tc.name);
        expect(body.sha256).toMatch(/^[a-f0-9]{64}$/);
      }

      // Empty file returns 400 (never 500)
      const fdEmpty = new FormData();
      fdEmpty.append("file", new Blob([new Uint8Array(0)]), "empty.txt");
      const resEmpty = await fetch(`http://127.0.0.1:${port}/api/inspect`, {
        method: "POST",
        headers: { "X-Teacher-Scan-Token": testToken },
        body: fdEmpty,
      });
      expect(resEmpty.status).toBe(400);

      // Corrupt/truncated PDF never causes unhandled HTTP 500
      const fdCorrupt = new FormData();
      fdCorrupt.append("file", new Blob([Buffer.from("%PDF-1.4\nNOT_A_VALID_PDF")]), "broken.pdf");
      const resCorrupt = await fetch(`http://127.0.0.1:${port}/api/inspect`, {
        method: "POST",
        headers: { "X-Teacher-Scan-Token": testToken },
        body: fdCorrupt,
      });
      expect(resCorrupt.status).toBeLessThan(500);
    } finally {
      proc.kill("SIGKILL");
    }
  }, 30000);

  it("disables /docs, /redoc, /openapi.json, and standalone UI / in production mode", async () => {
    const { spawn } = await import("node:child_process");
    const net = await import("node:net");
    const crypto = await import("node:crypto");

    const port = await new Promise<number>((resolve, reject) => {
      const srv = net.createServer();
      srv.listen(0, "127.0.0.1", () => {
        const addr = srv.address();
        const p = typeof addr === "object" && addr ? addr.port : 0;
        srv.close(() => resolve(p));
      });
      srv.on("error", reject);
    });

    const testToken = crypto.randomBytes(16).toString("hex");
    const appScript = path.resolve(__dirname, "../../../forensics/app.py");
    const venvPy = path.resolve(__dirname, "../../../forensics/.venv/Scripts/python.exe");
    const pyExe = fs.existsSync(venvPy) ? venvPy : "python";
    const proc = spawn(pyExe, [appScript], {
      env: {
        ...process.env,
        NODE_ENV: "production",
        TEACHER_SCAN_ENV: "production",
        TEACHER_SCAN_PORT: String(port),
        TEACHER_SCAN_INTERNAL_TOKEN: testToken,
      },
      stdio: "ignore",
    });

    try {
      let ready = false;
      for (let i = 0; i < 25; i++) {
        try {
          const ping = await fetch(`http://127.0.0.1:${port}/health`);
          if (ping.ok) {
            ready = true;
            break;
          }
        } catch {
          // wait for uvicorn
        }
        await new Promise((r) => setTimeout(r, 300));
      }
      expect(ready).toBe(true);

      for (const blockedPath of ["/", "/docs", "/redoc", "/openapi.json"]) {
        const r = await fetch(`http://127.0.0.1:${port}${blockedPath}`);
        expect(r.status, `Expected 404 for ${blockedPath} in production`).toBe(404);
      }

      const fd = new FormData();
      fd.append("file", new Blob([Buffer.from("Production inspect test\n")]), "prod.txt");
      const inspectRes = await fetch(`http://127.0.0.1:${port}/api/inspect`, {
        method: "POST",
        headers: { "X-Teacher-Scan-Token": testToken },
        body: fd,
      });
      expect(inspectRes.status).toBe(200);
    } finally {
      proc.kill("SIGKILL");
    }
  }, 25000);

  it("enforces ZIP entry limit (>500 entries) inside inspect_file_data CLI path", async () => {
    const { execFileSync } = await import("node:child_process");
    const appScript = path.resolve(__dirname, "../../../forensics/app.py");
    const venvPy = path.resolve(__dirname, "../../../forensics/.venv/Scripts/python.exe");
    const pyExe = fs.existsSync(venvPy) ? venvPy : "python";
    const out = execFileSync(
      pyExe,
      [
        "-c",
        `import sys, io, zipfile, importlib.util; spec = importlib.util.spec_from_file_location("ts_app", sys.argv[1]); mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod); buf = io.BytesIO();\nwith zipfile.ZipFile(buf, "w") as zf:\n  for i in range(505): zf.writestr(f"f{i}.txt", b"x")\ntry:\n  mod.inspect_file_data(buf.getvalue(), "many.zip")\n  sys.exit(1)\nexcept ValueError as e:\n  print(str(e))`,
        appScript,
      ],
      { encoding: "utf8" },
    );
    expect(out.trim()).toContain("500 entries limit");
  });

  it("refuses to decrypt or execute forensics/app.py.enc when given a wrong decryption key", async () => {
    const { spawnSync } = await import("node:child_process");
    const appScript = path.resolve(__dirname, "../../../forensics/app.py");
    const venvPy = path.resolve(__dirname, "../../../forensics/.venv/Scripts/python.exe");
    const pyExe = fs.existsSync(venvPy) ? venvPy : "python";
    const res = spawnSync(pyExe, [appScript], {
      env: {
        ...process.env,
        FORENSICS_DECRYPTION_KEY: "0".repeat(64),
      },
      encoding: "utf8",
    });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/Access denied|invalid forensics decryption key/i);
  });

  it("supports remote HTTPS Forensics API mode for clients without local key and blocks insecure remote HTTP", async () => {
    const { vi } = await import("vitest");
    const { spawnSync } = await import("node:child_process");
    const prevUrl = process.env["TEACHER_SCAN_URL"];
    const prevToken = process.env["TEACHER_SCAN_INTERNAL_TOKEN"];
    const prevInsecure = process.env["ALLOW_INSECURE_REMOTE_FORENSICS"];
    const originalFetch = globalThis.fetch;

    try {
      // 1. Plain HTTP remote URL is rejected before network/CLI
      process.env["TEACHER_SCAN_URL"] = "http://forensics.owner.example";
      delete process.env["ALLOW_INSECURE_REMOTE_FORENSICS"];
      const insecureRes = await PythonForensicsService.scanBuffer(
        Buffer.from("sample text"),
        "homework.txt",
      );
      expect(insecureRes.success).toBe(false);
      expect(insecureRes.error).toMatch(/HTTPS/i);

      // 2. HTTPS remote URL succeeds with X-Teacher-Scan-Token and never uses local CLI
      process.env["TEACHER_SCAN_URL"] = "https://forensics.owner.example";
      process.env["TEACHER_SCAN_INTERNAL_TOKEN"] = "client-api-token-for-remote-test";
      expect(PythonForensicsService.isRemoteServiceConfigured()).toBe(true);

      let capturedUrl = "";
      let capturedToken = "";
      globalThis.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        capturedUrl = String(input);
        const hdrs = (init?.headers || {}) as Record<string, string>;
        capturedToken = hdrs["X-Teacher-Scan-Token"] || "";
        return new Response(
          JSON.stringify({
            fileName: "homework.txt",
            fileSizeBytes: 11,
            fileSizeHuman: "11 B",
            sha256: "a".repeat(64),
            entropy: 3.1,
            riskScore: 0,
            badgeLevel: "ok",
            verdict: "Original / Clean",
            editPrediction: {
              isEdited: false,
              prediction: "ORIGINAL",
              confidence: 95,
              summary: "Remote scan verified original.",
              author: "Student",
              lastModifiedBy: "Student",
              authorMismatch: false,
              revisionCount: 1,
              totalEditingTimeMinutes: 5,
              editIndicators: [],
            },
            signals: [],
            automatedAiIndicators: [],
            warnings: [],
            metadata: {},
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }) as unknown as typeof fetch;

      const remoteOk = await PythonForensicsService.scanBuffer(
        Buffer.from("sample text"),
        "homework.txt",
      );
      expect(remoteOk.success).toBe(true);
      expect(capturedUrl).toBe("https://forensics.owner.example/api/inspect");
      expect(capturedToken).toBe("client-api-token-for-remote-test");
      expect(remoteOk.editPrediction.prediction).toBe("ORIGINAL");

      // 3. Remote outage returns clean error without falling back to local CLI
      globalThis.fetch = vi.fn(async () => {
        throw new Error("ECONNREFUSED");
      }) as unknown as typeof fetch;
      const remoteDown = await PythonForensicsService.scanBuffer(
        Buffer.from("sample text"),
        "homework.txt",
      );
      expect(remoteDown.success).toBe(false);
      expect(remoteDown.error).toMatch(/Remote Forensics API unavailable/i);

      // 4. Client startup script skips local Forensics cleanly (exit 0) when remote URL is configured
      const localProdScript = path.resolve(
        __dirname,
        "../../../infrastructure/scripts/local-prod.js",
      );
      const startupRes = spawnSync(process.execPath, [localProdScript, "forensics"], {
        env: {
          ...process.env,
          TEACHER_SCAN_URL: "https://forensics.owner.example",
        },
        encoding: "utf8",
      });
      expect(startupRes.status).toBe(0);
      expect(startupRes.stdout).toMatch(/Remote Forensics API configured/i);
    } finally {
      globalThis.fetch = originalFetch;
      if (prevUrl !== undefined) process.env["TEACHER_SCAN_URL"] = prevUrl;
      else delete process.env["TEACHER_SCAN_URL"];
      if (prevToken !== undefined) process.env["TEACHER_SCAN_INTERNAL_TOKEN"] = prevToken;
      else delete process.env["TEACHER_SCAN_INTERNAL_TOKEN"];
      if (prevInsecure !== undefined) process.env["ALLOW_INSECURE_REMOTE_FORENSICS"] = prevInsecure;
      else delete process.env["ALLOW_INSECURE_REMOTE_FORENSICS"];
    }
  });
});

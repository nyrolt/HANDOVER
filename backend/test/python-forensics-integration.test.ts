import { describe, it, expect } from "vitest";
import path from "path";
import fs from "fs";
import { PythonForensicsService } from "../../server/services/pythonForensicsService";
import { DocumentVerificationService } from "../../server/services/documentVerificationService";

describe("Teacher Scan Python Forensics & Edit Prediction Integration", () => {
  const sampleDocxPath =
    [
      path.resolve(
        process.cwd(),
        "server",
        "node_modules",
        "mammoth",
        "test",
        "test-data",
        "single-paragraph.docx",
      ),
      path.resolve(
        process.cwd(),
        "..",
        "server",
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
    const appScript = path.resolve(__dirname, "../../Teacher Scan/app.py");
    const venvPy = path.resolve(__dirname, "../../Teacher Scan/.venv/Scripts/python.exe");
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
          const ping = await fetch(`http://127.0.0.1:${port}/docs`);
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
    } finally {
      proc.kill("SIGKILL");
    }
  }, 20000);

  it("enforces ZIP entry limit (>500 entries) inside inspect_file_data CLI path", async () => {
    const { execFileSync } = await import("node:child_process");
    const appScript = path.resolve(__dirname, "../../Teacher Scan/app.py");
    const venvPy = path.resolve(__dirname, "../../Teacher Scan/.venv/Scripts/python.exe");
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
});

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
});

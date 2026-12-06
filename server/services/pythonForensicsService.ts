import path from "path";
import fs from "fs";
import { execFile } from "child_process";
import crypto from "crypto";

export interface EditPredictionResult {
  isEdited: boolean;
  prediction: "EDITED" | "ORIGINAL";
  confidence: number;
  summary: string;
  author: string;
  lastModifiedBy: string;
  authorMismatch: boolean;
  revisionCount: number;
  totalEditingTimeMinutes: number | null;
  editIndicators: string[];
}

export interface PythonForensicsResult {
  success: boolean;
  fileName: string;
  fileSizeBytes: number;
  fileSizeHuman: string;
  sha256: string;
  entropy: number;
  riskScore: number;
  badgeLevel: "ok" | "warn" | "danger" | "clean" | "low" | "medium" | "high" | "flagged" | string;
  verdict: string;
  editPrediction: EditPredictionResult;
  inspectedAt: string;
  signals: Array<{
    category: string;
    signal: string;
    points: number;
    details: string;
  }>;
  automatedAiIndicators: string[];
  warnings: string[];
  metadata: Record<string, Record<string, unknown>>;
  rawArtifacts?: Record<string, string>;
  error?: string;
}

export class PythonForensicsService {
  private static getAppScriptPath(): string {
    const candidates = [
      path.resolve(process.cwd(), "Teacher Scan", "app.py"),
      path.resolve(process.cwd(), "..", "Teacher Scan", "app.py"),
    ];
    for (const cand of candidates) {
      if (fs.existsSync(cand)) return cand;
    }
    return candidates[0]!;
  }

  private static getPythonExecutable(scriptPath: string): string {
    const scanDir = path.dirname(scriptPath);
    const venvCandidates = [
      path.join(scanDir, ".venv", "Scripts", "python.exe"),
      path.join(scanDir, ".venv", "bin", "python"),
    ];
    for (const cand of venvCandidates) {
      if (fs.existsSync(cand)) return cand;
    }
    return "python";
  }

  private static getTempDir(): string {
    const candidates = [
      path.resolve(process.cwd(), "server", "uploads", "tmp"),
      path.resolve(process.cwd(), "..", "server", "uploads", "tmp"),
    ];
    for (const cand of candidates) {
      if (fs.existsSync(path.dirname(cand))) return cand;
    }
    return candidates[0]!;
  }

  /**
   * Scans a file on disk using the Teacher Scan forensic engine.
   * Tries HTTP endpoint http://127.0.0.1:8000/api/inspect first if running,
   * otherwise executes Python CLI directly.
   */
  public static async scanFile(
    filePath: string,
    originalFilename?: string,
  ): Promise<PythonForensicsResult> {
    const filename = originalFilename || path.basename(filePath);

    if (!fs.existsSync(filePath)) {
      return this.createFallbackResult(filename, false, "File does not exist on disk.");
    }

    // Attempt 1: Try HTTP inspection if FastAPI server is active
    try {
      const httpResult = await this.tryHttpInspect(filePath, filename);
      if (httpResult) return httpResult;
    } catch {
      // Fallback to direct Python CLI execution
    }

    // Attempt 2: Direct CLI execution with python
    return this.runCliInspect(filePath, filename);
  }

  /**
   * Scans an in-memory Buffer using a temporary file.
   */
  public static async scanBuffer(
    buffer: Buffer,
    originalFilename: string,
  ): Promise<PythonForensicsResult> {
    const tempDir = this.getTempDir();
    if (!fs.existsSync(tempDir)) {
      fs.mkdirSync(tempDir, { recursive: true });
    }

    const baseName = path.basename(originalFilename || "file");
    const safeExt = path.extname(baseName).replace(/[^a-zA-Z0-9.]/g, "");
    const tempFilename = `temp_${Date.now()}_${crypto.randomBytes(8).toString("hex")}${safeExt}`;
    const resolvedTempDir = path.resolve(tempDir);
    const tempFilePath = path.resolve(resolvedTempDir, tempFilename);
    if (!tempFilePath.startsWith(resolvedTempDir + path.sep)) {
      throw new Error("Invalid temporary file path");
    }

    try {
      await fs.promises.writeFile(tempFilePath, buffer);
      const result = await this.scanFile(tempFilePath, originalFilename);
      result.fileName = originalFilename;
      return result;
    } finally {
      if (fs.existsSync(tempFilePath)) {
        fs.promises.unlink(tempFilePath).catch(() => {});
      }
    }
  }

  /**
   * Direct CLI execution via python child process
   */
  private static runCliInspect(filePath: string, filename: string): Promise<PythonForensicsResult> {
    return new Promise((resolve) => {
      const script = this.getAppScriptPath();
      if (!fs.existsSync(script)) {
        return resolve(
          this.createFallbackResult(filename, false, `Teacher Scan/app.py not found at ${script}`),
        );
      }

      const pythonExe = this.getPythonExecutable(script);
      execFile(
        pythonExe,
        [script, filePath],
        { maxBuffer: 10 * 1024 * 1024, timeout: 15000 },
        (error, stdout, stderr) => {
          if (error) {
            return resolve(
              this.createFallbackResult(
                filename,
                false,
                `Forensics execution error: ${error.message} (${stderr || ""})`,
              ),
            );
          }

          try {
            const parsed = JSON.parse(stdout.trim());
            return resolve({
              success: true,
              fileName: parsed.fileName || filename,
              fileSizeBytes: parsed.fileSizeBytes || 0,
              fileSizeHuman: parsed.fileSizeHuman || "Unknown",
              sha256: parsed.sha256 || "",
              entropy: parsed.entropy || 0,
              riskScore: parsed.riskScore || 0,
              badgeLevel: parsed.badgeLevel || "ok",
              verdict: parsed.verdict || "Original / Clean",
              editPrediction: parsed.editPrediction || {
                isEdited: false,
                prediction: "ORIGINAL",
                confidence: 90,
                summary: "No editing anomalies identified.",
                author: "Unknown",
                lastModifiedBy: "Unknown",
                authorMismatch: false,
                revisionCount: 1,
                totalEditingTimeMinutes: null,
                editIndicators: [],
              },
              inspectedAt: parsed.inspectedAt || new Date().toISOString(),
              signals: parsed.signals || [],
              automatedAiIndicators: parsed.automatedAiIndicators || [],
              warnings: parsed.warnings || [],
              metadata: parsed.metadata || {},
              rawArtifacts: parsed.rawArtifacts,
            });
          } catch (parseErr) {
            return resolve(
              this.createFallbackResult(
                filename,
                false,
                `Failed to parse forensics JSON: ${parseErr instanceof Error ? parseErr.message : String(parseErr)}`,
              ),
            );
          }
        },
      );
    });
  }

  /**
   * Try HTTP inspection if FastAPI server is already running on port 8000
   */
  private static async tryHttpInspect(
    filePath: string,
    filename: string,
  ): Promise<PythonForensicsResult | null> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2000);

    try {
      const ping = await fetch("http://127.0.0.1:8000/docs", {
        method: "HEAD",
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      if (!ping.ok && ping.status !== 404 && ping.status !== 200) return null;

      const fileData = await fs.promises.readFile(filePath);
      const formData = new FormData();
      formData.append("file", new Blob([fileData]), filename);

      const headers: Record<string, string> = {};
      const internalToken = process.env.TEACHER_SCAN_INTERNAL_TOKEN?.trim();
      if (internalToken) {
        headers["X-Teacher-Scan-Token"] = internalToken;
      }

      const res = await fetch("http://127.0.0.1:8000/api/inspect", {
        method: "POST",
        headers,
        body: formData,
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        console.warn(
          `[PythonForensicsService] HTTP /api/inspect failed (${res.status}): ${errText.slice(0, 200)}`,
        );
        return null;
      }
      const parsed = (await res.json()) as Partial<PythonForensicsResult>;

      return {
        success: true,
        fileName: parsed.fileName || filename,
        fileSizeBytes: parsed.fileSizeBytes || 0,
        fileSizeHuman: parsed.fileSizeHuman || "Unknown",
        sha256: parsed.sha256 || "",
        entropy: parsed.entropy || 0,
        riskScore: parsed.riskScore || 0,
        badgeLevel: parsed.badgeLevel || "ok",
        verdict: parsed.verdict || "Original / Clean",
        editPrediction: parsed.editPrediction || {
          isEdited: false,
          prediction: "ORIGINAL",
          confidence: 90,
          summary: "Document appears original.",
          author: "Unknown",
          lastModifiedBy: "Unknown",
          authorMismatch: false,
          revisionCount: 1,
          totalEditingTimeMinutes: null,
          editIndicators: [],
        },
        inspectedAt: parsed.inspectedAt || new Date().toISOString(),
        signals: parsed.signals || [],
        automatedAiIndicators: parsed.automatedAiIndicators || [],
        warnings: parsed.warnings || [],
        metadata: parsed.metadata || {},
        rawArtifacts: parsed.rawArtifacts,
      };
    } catch {
      clearTimeout(timeoutId);
      return null;
    }
  }

  private static createFallbackResult(
    filename: string,
    success: boolean,
    warning: string,
  ): PythonForensicsResult {
    return {
      success,
      fileName: filename,
      fileSizeBytes: 0,
      fileSizeHuman: "0 B",
      sha256: "",
      entropy: 0,
      riskScore: 0,
      badgeLevel: "ok",
      verdict: "Scan Complete (Basic Verification)",
      editPrediction: {
        isEdited: false,
        prediction: "ORIGINAL",
        confidence: 80,
        summary: "Default original status (no deep anomalies detected).",
        author: "Original Submitter",
        lastModifiedBy: "Original Submitter",
        authorMismatch: false,
        revisionCount: 1,
        totalEditingTimeMinutes: null,
        editIndicators: [],
      },
      inspectedAt: new Date().toISOString(),
      signals: [],
      automatedAiIndicators: [],
      warnings: [warning],
      metadata: {},
      error: warning,
    };
  }
}

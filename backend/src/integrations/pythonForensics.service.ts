import path from "node:path";
import fs from "node:fs";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { DEFAULT_TEMP_DIR, FORENSICS_SCRIPT_PATH } from "../config/paths";
import { assertAllowedEgressUrl } from "../middleware/firewall.middleware";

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

type RawSignal = {
  category?: string;
  signal?: string;
  points?: number;
  details?: string;
  detail?: string;
};

export class PythonForensicsService {
  private static getServiceBaseUrl(): string {
    return (process.env["TEACHER_SCAN_URL"] || "http://127.0.0.1:8000").replace(/\/+$/, "");
  }

  private static getInspectTimeoutMs(): number {
    const parsed = parseInt(process.env["TEACHER_SCAN_TIMEOUT_MS"] || "20000", 10);
    return Number.isFinite(parsed) && parsed >= 2000 ? parsed : 20000;
  }

  private static getAppScriptPath(): string {
    return FORENSICS_SCRIPT_PATH;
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
    return DEFAULT_TEMP_DIR;
  }

  private static normalizeParsedResult(
    parsed: Omit<Partial<PythonForensicsResult>, "signals"> & { signals?: RawSignal[] },
    filename: string,
  ): PythonForensicsResult {
    const normalizedSignals = (parsed.signals || []).map((s) => ({
      category: String(s.category || "Forensics"),
      signal: String(s.signal || "Signal"),
      points: Number(s.points || 0),
      details: String(s.details ?? s.detail ?? ""),
    }));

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
        summary: "No editing anomalies identified.",
        author: "Unknown",
        lastModifiedBy: "Unknown",
        authorMismatch: false,
        revisionCount: 1,
        totalEditingTimeMinutes: null,
        editIndicators: [],
      },
      inspectedAt: parsed.inspectedAt || new Date().toISOString(),
      signals: normalizedSignals,
      automatedAiIndicators: parsed.automatedAiIndicators || [],
      warnings: parsed.warnings || [],
      metadata: parsed.metadata || {},
      rawArtifacts: parsed.rawArtifacts,
    };
  }

  private static isCliFallbackAllowed(): boolean {
    if (process.env["NODE_ENV"] === "production") {
      return process.env["ALLOW_FORENSICS_CLI_FALLBACK"] === "true";
    }
    return true;
  }

  public static async scanFile(
    filePath: string,
    originalFilename?: string,
  ): Promise<PythonForensicsResult> {
    const filename = originalFilename || path.basename(filePath);
    if (!fs.existsSync(filePath)) {
      return this.createFallbackResult(filename, false, "File does not exist on disk.");
    }

    try {
      const buffer = await fs.promises.readFile(filePath);
      const httpResult = await this.tryHttpInspectBuffer(buffer, filename);
      if (httpResult) return httpResult;
    } catch {
      // Fall back to CLI below when permitted
    }

    if (!this.isCliFallbackAllowed()) {
      return this.createFallbackResult(
        filename,
        false,
        "Forensics HTTP service unavailable and local CLI fallback is disabled in production.",
      );
    }

    return this.runCliInspect(filePath, filename);
  }

  /**
   * Scans an in-memory Buffer: attempts HTTP microservice directly first (zero disk I/O),
   * falling back to temp-file CLI execution only when HTTP is unavailable and fallback is permitted.
   */
  public static async scanBuffer(
    buffer: Buffer,
    originalFilename: string,
  ): Promise<PythonForensicsResult> {
    try {
      const httpResult = await this.tryHttpInspectBuffer(buffer, originalFilename);
      if (httpResult) {
        httpResult.fileName = originalFilename;
        return httpResult;
      }
    } catch {
      // Fallback to local CLI if permitted
    }

    if (!this.isCliFallbackAllowed()) {
      return this.createFallbackResult(
        originalFilename,
        false,
        "Forensics HTTP service unavailable and local CLI fallback is disabled in production.",
      );
    }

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
      const result = await this.runCliInspect(tempFilePath, originalFilename);
      result.fileName = originalFilename;
      return result;
    } finally {
      if (fs.existsSync(tempFilePath)) {
        fs.promises.unlink(tempFilePath).catch(() => {});
      }
    }
  }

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
        { maxBuffer: 10 * 1024 * 1024, timeout: this.getInspectTimeoutMs() },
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
            const parsed = JSON.parse(stdout.trim()) as Partial<PythonForensicsResult> & {
              signals?: RawSignal[];
            };
            return resolve(this.normalizeParsedResult(parsed, filename));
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

  private static async tryHttpInspectBuffer(
    buffer: Buffer,
    filename: string,
  ): Promise<PythonForensicsResult | null> {
    const baseUrl = this.getServiceBaseUrl();
    try {
      assertAllowedEgressUrl(baseUrl);
    } catch (egressErr) {
      const reason =
        egressErr instanceof Error ? egressErr.message : "Blocked forensics egress URL";
      console.warn(`[PythonForensicsService] Blocked egress URL: ${reason}`);
      return this.createFallbackResult(filename, false, reason);
    }

    const healthController = new AbortController();
    const healthTimer = setTimeout(() => healthController.abort(), 1500);

    try {
      const ping = await fetch(`${baseUrl}/health`, {
        method: "GET",
        signal: healthController.signal,
      }).catch(() =>
        fetch(`${baseUrl}/docs`, {
          method: "HEAD",
          signal: healthController.signal,
        }),
      );
      clearTimeout(healthTimer);
      if (!ping.ok && ping.status !== 404 && ping.status !== 200) return null;

      const formData = new FormData();
      formData.append("file", new Blob([new Uint8Array(buffer)]), filename);

      const headers: Record<string, string> = {};
      const internalToken = process.env["TEACHER_SCAN_INTERNAL_TOKEN"]?.trim();
      if (internalToken) {
        headers["X-Teacher-Scan-Token"] = internalToken;
      }

      const inspectController = new AbortController();
      const inspectTimer = setTimeout(() => inspectController.abort(), this.getInspectTimeoutMs());

      try {
        const res = await fetch(`${baseUrl}/api/inspect`, {
          method: "POST",
          headers,
          body: formData,
          signal: inspectController.signal,
        });

        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          console.warn(
            `[PythonForensicsService] HTTP /api/inspect failed (${res.status}): ${errText.slice(0, 200)}`,
          );
          if (res.status === 401 || res.status === 403 || res.status === 413) {
            return this.createFallbackResult(
              filename,
              false,
              `Forensics HTTP service rejected request (${res.status})`,
            );
          }
          return null;
        }
        const parsed = (await res.json()) as Partial<PythonForensicsResult> & {
          signals?: RawSignal[];
        };
        return this.normalizeParsedResult(parsed, filename);
      } finally {
        clearTimeout(inspectTimer);
      }
    } catch {
      clearTimeout(healthTimer);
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
      badgeLevel: "warn",
      verdict: "Forensics Unavailable (Basic Verification)",
      editPrediction: {
        isEdited: false,
        prediction: "ORIGINAL",
        confidence: 0,
        summary: "Teacher Scan engine unavailable; deep metadata/tampering inspection was skipped.",
        author: "Unknown",
        lastModifiedBy: "Unknown",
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

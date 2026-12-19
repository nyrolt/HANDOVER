import path from "node:path";
import fs from "node:fs";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { z } from "zod";
import { DEFAULT_TEMP_DIR, FORENSICS_SCRIPT_PATH, REPO_ROOT } from "../config/paths";
import { assertAllowedEgressUrl } from "../middleware/firewall.middleware";
import { logger } from "../config/logger";
import { FileStorageService } from "./fileStorage.service";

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

const ForensicsSignalSchema = z
  .object({
    category: z.string().max(100).optional(),
    signal: z.string().max(200).optional(),
    points: z.number().finite().min(-100).max(100).optional(),
    details: z.string().max(1000).optional(),
    detail: z.string().max(1000).optional(),
  })
  .strict();

const EditPredictionSchema = z
  .object({
    isEdited: z.boolean(),
    prediction: z.enum(["EDITED", "ORIGINAL"]),
    confidence: z.number().finite().min(0).max(100),
    summary: z.string().max(2000),
    author: z.string().max(500).default("Unknown"),
    lastModifiedBy: z.string().max(500).default("Unknown"),
    authorMismatch: z.boolean().default(false),
    revisionCount: z.number().int().min(0).max(100_000).default(1),
    totalEditingTimeMinutes: z.number().finite().min(0).max(10_000_000).nullable().default(null),
    editIndicators: z.array(z.string().max(500)).max(200).default([]),
  })
  .strict();

export const ForensicsEngineResponseSchema = z
  .object({
    success: z.literal(true).optional(),
    fileName: z.string().max(500).optional(),
    fileSizeBytes: z
      .number()
      .int()
      .min(0)
      .max(25 * 1024 * 1024)
      .default(0),
    fileSizeHuman: z.string().max(64).default("Unknown"),
    sha256: z.string().max(128).default(""),
    entropy: z.number().finite().min(0).max(8.5).default(0),
    riskScore: z.number().finite().min(0).max(100),
    badgeLevel: z.string().max(32).default("ok"),
    verdict: z.string().max(500).default("Original / Clean"),
    editPrediction: EditPredictionSchema,
    inspectedAt: z.string().max(64).optional(),
    signals: z.array(ForensicsSignalSchema).max(200).default([]),
    automatedAiIndicators: z.array(z.string().max(500)).max(200).default([]),
    warnings: z.array(z.string().max(500)).max(200).default([]),
    metadata: z
      .record(z.string().max(100), z.record(z.string().max(100), z.unknown()))
      .refine((m) => Object.keys(m).length <= 100, "Too many metadata sections")
      .default({}),
    rawArtifacts: z
      .record(z.string().max(100), z.string().max(50_000))
      .refine((r) => Object.keys(r).length <= 50, "Too many raw artifacts")
      .optional(),
  })
  .strict();

export class PythonForensicsService {
  private static readonly MAX_FILE_BYTES = 25 * 1024 * 1024;
  private static readonly MAX_INSPECT_TIMEOUT_MS = 60_000;
  private static readonly MAX_HTTP_RESPONSE_BYTES = 2 * 1024 * 1024;
  private static readonly MAX_CONCURRENT_CLI = 2;
  private static activeCliRuns = 0;
  private static cliWaitQueue: Array<() => void> = [];

  private static getServiceBaseUrl(): string {
    return (process.env["TEACHER_SCAN_URL"] || "http://127.0.0.1:8000").replace(/\/+$/, "");
  }

  private static getInspectTimeoutMs(): number {
    const parsed = parseInt(process.env["TEACHER_SCAN_TIMEOUT_MS"] || "20000", 10);
    if (!Number.isFinite(parsed) || parsed < 2000) return 20000;
    return Math.min(parsed, this.MAX_INSPECT_TIMEOUT_MS);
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

  private static normalizeParsedResult(raw: unknown, filename: string): PythonForensicsResult {
    const validated = ForensicsEngineResponseSchema.safeParse(raw);
    if (!validated.success) {
      logger.warn("PythonForensicsService rejected invalid engine response", {
        issueCount: validated.error.issues.length,
        firstIssue: validated.error.issues[0]?.path.join(".") || "root",
      });
      return this.createFallbackResult(filename, false, "Forensics inspection failed");
    }

    const data = validated.data;
    const normalizedSignals = data.signals.map((s) => ({
      category: s.category || "Forensics",
      signal: s.signal || "Signal",
      points: s.points ?? 0,
      details: s.details ?? s.detail ?? "",
    }));

    return {
      success: data.success ?? true,
      fileName: data.fileName || filename,
      fileSizeBytes: data.fileSizeBytes,
      fileSizeHuman: data.fileSizeHuman,
      sha256: data.sha256,
      entropy: data.entropy,
      riskScore: data.riskScore,
      badgeLevel: data.badgeLevel,
      verdict: data.verdict,
      editPrediction: data.editPrediction,
      inspectedAt: data.inspectedAt || new Date().toISOString(),
      signals: normalizedSignals,
      automatedAiIndicators: data.automatedAiIndicators,
      warnings: data.warnings,
      metadata: data.metadata,
      rawArtifacts: data.rawArtifacts,
    };
  }

  private static isLoopbackHostname(hostname: string): boolean {
    const h = hostname.toLowerCase();
    return h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "[::1]";
  }

  public static isRemoteServiceConfigured(): boolean {
    try {
      const parsed = new URL(this.getServiceBaseUrl());
      return !this.isLoopbackHostname(parsed.hostname);
    } catch {
      return false;
    }
  }

  public static hasLocalDecryptionKey(): boolean {
    if (process.env["FORENSICS_DECRYPTION_KEY"]?.trim()) {
      return true;
    }
    return fs.existsSync(path.join(REPO_ROOT, "forensics.key"));
  }

  private static isCliFallbackAllowed(): boolean {
    if (process.env["NODE_ENV"] === "production") {
      return false;
    }
    if (this.isRemoteServiceConfigured()) {
      return false;
    }
    if (!this.hasLocalDecryptionKey()) {
      return false;
    }
    return true;
  }

  private static isConnectionRefusedError(err: unknown): boolean {
    if (!err || typeof err !== "object") return false;
    const rec = err as {
      name?: string;
      code?: string;
      message?: string;
      cause?: { code?: string; errors?: Array<{ code?: string }> };
    };
    if (rec.name === "AbortError") return false;
    if (rec.code === "ECONNREFUSED") return true;
    if (rec.cause?.code === "ECONNREFUSED") return true;
    if (Array.isArray(rec.cause?.errors)) {
      if (rec.cause.errors.some((e) => e?.code === "ECONNREFUSED")) return true;
    }
    return typeof rec.message === "string" && rec.message.includes("ECONNREFUSED");
  }

  private static async readResponseTextWithLimit(res: Response, maxBytes: number): Promise<string> {
    const contentLengthHeader = res.headers.get("content-length");
    if (contentLengthHeader) {
      const declared = Number(contentLengthHeader);
      if (Number.isFinite(declared) && declared > maxBytes) {
        throw new Error("Forensics HTTP response exceeds maximum allowed size");
      }
    }

    if (!res.body) {
      const text = await res.text();
      if (Buffer.byteLength(text, "utf8") > maxBytes) {
        throw new Error("Forensics HTTP response exceeds maximum allowed size");
      }
      return text;
    }

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new Error("Forensics HTTP response exceeds maximum allowed size");
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }

    return Buffer.concat(chunks, totalBytes).toString("utf8");
  }

  private static async acquireCliSlot(): Promise<void> {
    if (this.activeCliRuns < this.MAX_CONCURRENT_CLI) {
      this.activeCliRuns++;
      return;
    }
    await new Promise<void>((resolve) => {
      this.cliWaitQueue.push(() => {
        this.activeCliRuns++;
        resolve();
      });
    });
  }

  private static releaseCliSlot(): void {
    this.activeCliRuns = Math.max(0, this.activeCliRuns - 1);
    const next = this.cliWaitQueue.shift();
    if (next) {
      next();
    }
  }

  private static readonly GENERIC_FAILURE_MESSAGE = "Forensics inspection failed";

  private static getCliDisabledReason(): string {
    if (this.isRemoteServiceConfigured()) {
      return "Remote Forensics API unavailable. Verify TEACHER_SCAN_URL and network connectivity.";
    }
    if (!this.hasLocalDecryptionKey()) {
      return "Local forensics decryption key not installed. Configure TEACHER_SCAN_URL to connect to the hosted Forensics API.";
    }
    return "Forensics HTTP service unavailable and local CLI fallback is disabled in production.";
  }

  public static async scanFile(
    filePath: string,
    originalFilename?: string,
  ): Promise<PythonForensicsResult> {
    const filename = originalFilename || path.basename(filePath);
    if (!fs.existsSync(filePath)) {
      logger.warn("PythonForensicsService scanFile target missing", { filename });
      return this.createFallbackResult(filename, false, this.GENERIC_FAILURE_MESSAGE);
    }

    let fileSize = 0;
    try {
      const stat = await fs.promises.stat(filePath);
      fileSize = stat.size;
    } catch (err) {
      logger.warn("PythonForensicsService scanFile stat failed", {
        reason: err instanceof Error ? err.message : String(err),
      });
      return this.createFallbackResult(filename, false, this.GENERIC_FAILURE_MESSAGE);
    }

    if (fileSize === 0 || fileSize > this.MAX_FILE_BYTES) {
      logger.warn("PythonForensicsService rejected file outside size bounds", {
        fileSize,
        maxBytes: this.MAX_FILE_BYTES,
      });
      return this.createFallbackResult(filename, false, this.GENERIC_FAILURE_MESSAGE);
    }

    try {
      const buffer = await fs.promises.readFile(filePath);
      const httpResult = await this.tryHttpInspectBuffer(buffer, filename);
      if (httpResult) return httpResult;
    } catch (err) {
      logger.warn("PythonForensicsService scanFile HTTP attempt failed", {
        reason: err instanceof Error ? err.message : String(err),
      });
      return this.createFallbackResult(filename, false, this.GENERIC_FAILURE_MESSAGE);
    }

    if (!this.isCliFallbackAllowed()) {
      logger.warn("PythonForensicsService CLI fallback disabled", {
        reason: this.getCliDisabledReason(),
      });
      return this.createFallbackResult(filename, false, this.GENERIC_FAILURE_MESSAGE);
    }

    return this.runCliInspect(filePath, filename);
  }

  /**
   * Scans an in-memory Buffer: attempts HTTP microservice directly first (zero disk I/O),
   * falling back to temp-file CLI execution only on connection refused in non-production.
   */
  public static async scanBuffer(
    buffer: Buffer,
    originalFilename: string,
  ): Promise<PythonForensicsResult> {
    if (buffer.length === 0 || buffer.length > this.MAX_FILE_BYTES) {
      logger.warn("PythonForensicsService rejected buffer outside size bounds", {
        fileSize: buffer.length,
        maxBytes: this.MAX_FILE_BYTES,
      });
      return this.createFallbackResult(originalFilename, false, this.GENERIC_FAILURE_MESSAGE);
    }

    try {
      const httpResult = await this.tryHttpInspectBuffer(buffer, originalFilename);
      if (httpResult) {
        httpResult.fileName = originalFilename;
        return httpResult;
      }
    } catch (err) {
      logger.warn("PythonForensicsService scanBuffer HTTP attempt failed", {
        reason: err instanceof Error ? err.message : String(err),
      });
      return this.createFallbackResult(originalFilename, false, this.GENERIC_FAILURE_MESSAGE);
    }

    if (!this.isCliFallbackAllowed()) {
      logger.warn("PythonForensicsService CLI fallback disabled", {
        reason: this.getCliDisabledReason(),
      });
      return this.createFallbackResult(originalFilename, false, this.GENERIC_FAILURE_MESSAGE);
    }

    const tempDir = this.getTempDir();
    await fs.promises.mkdir(tempDir, { recursive: true });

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
      await fs.promises.unlink(tempFilePath).catch(() => {});
    }
  }

  private static readonly FORENSICS_ENV_ALLOWLIST = [
    "PATH",
    "SYSTEMROOT",
    "WINDIR",
    "TEMP",
    "TMP",
    "LANG",
    "FORENSICS_DECRYPTION_KEY",
    "TEACHER_SCAN_INTERNAL_TOKEN",
    "TEACHER_SCAN_HOST",
    "TEACHER_SCAN_PORT",
    "TEACHER_SCAN_ENV",
    "NODE_ENV",
  ] as const;

  private static buildChildEnv(): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {
      PYTHONNOUSERSITE: "1",
      PYTHONUTF8: "1",
      PYTHONIOENCODING: "utf-8",
    };
    const lookup = new Map<string, string>();
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined) {
        lookup.set(k.toUpperCase(), v);
      }
    }
    for (const key of this.FORENSICS_ENV_ALLOWLIST) {
      const val = lookup.get(key);
      if (val !== undefined) {
        env[key] = val;
      }
    }
    return env;
  }

  private static async runCliInspect(
    filePath: string,
    filename: string,
  ): Promise<PythonForensicsResult> {
    const script = this.getAppScriptPath();
    if (!fs.existsSync(script)) {
      logger.error("PythonForensicsService CLI script not found", undefined, { script });
      return this.createFallbackResult(filename, false, this.GENERIC_FAILURE_MESSAGE);
    }

    await this.acquireCliSlot();
    try {
      return await new Promise<PythonForensicsResult>((resolve) => {
        const pythonExe = this.getPythonExecutable(script);
        execFile(
          pythonExe,
          [script, filePath],
          {
            maxBuffer: 10 * 1024 * 1024,
            timeout: this.getInspectTimeoutMs(),
            killSignal: "SIGKILL",
            env: this.buildChildEnv(),
          },
          (error, stdout, stderr) => {
            if (error) {
              logger.error("PythonForensicsService CLI execution failed", error, {
                stderr: String(stderr || "").slice(0, 1000),
              });
              return resolve(
                this.createFallbackResult(filename, false, this.GENERIC_FAILURE_MESSAGE),
              );
            }

            try {
              const parsed: unknown = JSON.parse(stdout.trim());
              return resolve(this.normalizeParsedResult(parsed, filename));
            } catch (parseErr) {
              logger.warn("PythonForensicsService CLI returned invalid JSON", {
                reason: parseErr instanceof Error ? parseErr.message : String(parseErr),
              });
              return resolve(
                this.createFallbackResult(filename, false, this.GENERIC_FAILURE_MESSAGE),
              );
            }
          },
        );
      });
    } finally {
      this.releaseCliSlot();
    }
  }

  private static async tryHttpInspectBuffer(
    buffer: Buffer,
    filename: string,
  ): Promise<PythonForensicsResult | null> {
    const baseUrl = this.getServiceBaseUrl();
    try {
      const parsed = new URL(baseUrl);
      const allowInsecureRemote =
        process.env["NODE_ENV"] !== "production" &&
        process.env["ALLOW_INSECURE_REMOTE_FORENSICS"] === "true";
      if (
        !this.isLoopbackHostname(parsed.hostname) &&
        parsed.protocol !== "https:" &&
        !allowInsecureRemote
      ) {
        logger.warn("PythonForensicsService rejected insecure remote URL", {
          host: parsed.hostname,
          protocol: parsed.protocol,
        });
        return this.createFallbackResult(filename, false, this.GENERIC_FAILURE_MESSAGE);
      }
      assertAllowedEgressUrl(baseUrl);
    } catch (egressErr) {
      const reason =
        egressErr instanceof Error ? egressErr.message : "Blocked forensics egress URL";
      logger.warn("PythonForensicsService blocked egress URL", { reason });
      return this.createFallbackResult(filename, false, this.GENERIC_FAILURE_MESSAGE);
    }

    // Send POST /api/inspect directly without a redundant pre-flight GET /health round-trip
    const safeFilename = FileStorageService.sanitizeFilename(filename);
    const formData = new FormData();
    formData.append("file", new Blob([new Uint8Array(buffer)]), safeFilename);

    const headers: Record<string, string> = {};
    const internalToken = process.env["TEACHER_SCAN_INTERNAL_TOKEN"]?.trim() || "";
    if (process.env["NODE_ENV"] === "production") {
      if (internalToken.length < 32 || internalToken === "CHANGE_ME_RANDOM_HEX_TOKEN") {
        logger.error(
          "PythonForensicsService blocked scan: TEACHER_SCAN_INTERNAL_TOKEN missing or shorter than 32 characters in production",
        );
        return this.createFallbackResult(filename, false, this.GENERIC_FAILURE_MESSAGE);
      }
    } else if (!internalToken) {
      logger.warn(
        "PythonForensicsService TEACHER_SCAN_INTERNAL_TOKEN is unset in non-production mode",
      );
    }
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
        redirect: "error",
        signal: inspectController.signal,
      });

      if (!res.ok) {
        const errText = await this.readResponseTextWithLimit(res, 4096).catch(() => "");
        logger.warn("PythonForensicsService HTTP /api/inspect failed", {
          statusCode: res.status,
          detail: errText.slice(0, 200),
        });
        return this.createFallbackResult(filename, false, this.GENERIC_FAILURE_MESSAGE);
      }

      const rawText = await this.readResponseTextWithLimit(res, this.MAX_HTTP_RESPONSE_BYTES);
      const parsed: unknown = JSON.parse(rawText);
      return this.normalizeParsedResult(parsed, filename);
    } catch (err) {
      if (this.isConnectionRefusedError(err)) {
        return null;
      }
      logger.warn("PythonForensicsService HTTP /api/inspect aborted or invalid", {
        reason: err instanceof Error ? err.message : String(err),
      });
      return this.createFallbackResult(filename, false, this.GENERIC_FAILURE_MESSAGE);
    } finally {
      clearTimeout(inspectTimer);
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

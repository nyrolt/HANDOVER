import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DEFAULT_UPLOADS_DIR } from "../config/paths";
import { assertAllowedEgressUrl } from "../middleware/firewall.middleware";

const UPLOAD_BASE_DIR = DEFAULT_UPLOADS_DIR;

export interface StoredFileInfo {
  originalFilename: string;
  storedFilename: string;
  storagePath: string;
  fileMimeType: string;
  fileSize: number;
  checksumSha256: string;
}

export interface MagicByteValidation {
  valid: boolean;
  detectedMime: string;
  message?: string;
}

export interface StorageDriver {
  saveObject(
    buffer: Buffer,
    storedFilename: string,
    subfolder: string,
    contentType: string,
  ): Promise<string>;
  readObject(storagePath: string): Promise<Buffer>;
  deleteObject(storagePath: string): Promise<boolean>;
}

function isWithinBaseDir(baseDir: string, candidatePath: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(candidatePath);
  const rel = path.relative(resolvedBase, resolvedTarget);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function sanitizeSubfolder(subfolder: string): string {
  const trimmed = subfolder.trim().replace(/^[/\\]+|[/\\]+$/g, "");
  if (!trimmed) return "";
  const segments = trimmed.split(/[/\\]+/).filter(Boolean);
  for (const seg of segments) {
    if (seg === "." || seg === ".." || !/^[a-zA-Z0-9_-]+$/.test(seg)) {
      throw new Error(`Invalid storage subfolder: ${subfolder}`);
    }
  }
  return segments.join(path.sep);
}

export class LocalStorageDriver implements StorageDriver {
  public async saveObject(
    buffer: Buffer,
    storedFilename: string,
    subfolder: string,
    _contentType: string,
  ): Promise<string> {
    const safeSub = sanitizeSubfolder(subfolder);
    const safeFile = path.basename(storedFilename);
    const targetDir = safeSub ? path.resolve(UPLOAD_BASE_DIR, safeSub) : UPLOAD_BASE_DIR;
    const storagePath = path.resolve(targetDir, safeFile);

    if (!isWithinBaseDir(UPLOAD_BASE_DIR, storagePath)) {
      throw new Error("Directory traversal attempt detected");
    }

    await fs.promises.mkdir(targetDir, { recursive: true });
    await fs.promises.writeFile(storagePath, buffer);
    return storagePath;
  }

  public async readObject(filePath: string): Promise<Buffer> {
    const resolved = path.resolve(filePath);
    if (!isWithinBaseDir(UPLOAD_BASE_DIR, resolved)) {
      throw new Error("Directory traversal attempt detected");
    }
    return await fs.promises.readFile(resolved);
  }

  public async deleteObject(filePath: string): Promise<boolean> {
    try {
      const resolved = path.resolve(filePath);
      if (!isWithinBaseDir(UPLOAD_BASE_DIR, resolved)) return false;
      if (fs.existsSync(resolved)) {
        await fs.promises.unlink(resolved);
        return true;
      }
    } catch {
      // Ignore deletion errors
    }
    return false;
  }
}

export class SupabaseStorageDriver implements StorageDriver {
  private readonly baseUrl: string;
  private readonly serviceKey: string;
  private readonly bucket: string;
  private readonly timeoutMs: number;

  constructor(
    baseUrl = process.env["SUPABASE_URL"] || "",
    serviceKey = process.env["SUPABASE_SERVICE_ROLE_KEY"] || "",
    bucket = process.env["SUPABASE_STORAGE_BUCKET"] || "handover-submissions",
    timeoutMs?: number,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.serviceKey = serviceKey;
    this.bucket = bucket;
    const envTimeout = Number.parseInt(process.env["SUPABASE_STORAGE_TIMEOUT_MS"] || "15000", 10);
    const resolvedTimeout = timeoutMs ?? (Number.isFinite(envTimeout) ? envTimeout : 15000);
    this.timeoutMs = Math.max(500, resolvedTimeout);
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    operation: "upload" | "read" | "delete",
  ): Promise<Response> {
    try {
      return await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err: unknown) {
      const name = err instanceof Error ? err.name : "";
      if (name === "TimeoutError" || name === "AbortError") {
        throw new Error(`Supabase storage ${operation} timed out after ${this.timeoutMs}ms`);
      }
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`Supabase storage ${operation} failed: ${message}`);
    }
  }

  private assertConfigured(): void {
    if (!this.baseUrl || !this.serviceKey) {
      throw new Error("SupabaseStorageDriver requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
    }
    assertAllowedEgressUrl(this.baseUrl);
  }

  private buildObjectKey(storedFilename: string, subfolder: string): string {
    const cleanSub = sanitizeSubfolder(subfolder).replace(/\\/g, "/");
    const safeFile = path.basename(storedFilename);
    return cleanSub ? `${cleanSub}/${safeFile}` : safeFile;
  }

  private normalizeObjectKey(storagePath: string): string {
    const prefix = `supabase://${this.bucket}/`;
    const key = storagePath.startsWith(prefix) ? storagePath.slice(prefix.length) : storagePath;
    if (!key || key.includes("..") || key.startsWith("/")) {
      throw new Error("Invalid Supabase storage key");
    }
    return key;
  }

  public async saveObject(
    buffer: Buffer,
    storedFilename: string,
    subfolder: string,
    contentType: string,
  ): Promise<string> {
    this.assertConfigured();
    const key = this.buildObjectKey(storedFilename, subfolder);
    const url = `${this.baseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}/${key}`;
    const res = await this.fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.serviceKey}`,
          apikey: this.serviceKey,
          "Content-Type": contentType || "application/octet-stream",
          "x-upsert": "false",
        },
        body: new Uint8Array(buffer),
      },
      "upload",
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => res.statusText);
      throw new Error(`Supabase storage upload failed (${res.status}): ${detail}`);
    }
    return `supabase://${this.bucket}/${key}`;
  }

  public async readObject(storagePath: string): Promise<Buffer> {
    this.assertConfigured();
    const key = this.normalizeObjectKey(storagePath);
    const url = `${this.baseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}/${key}`;
    const res = await this.fetchWithTimeout(
      url,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${this.serviceKey}`,
          apikey: this.serviceKey,
        },
      },
      "read",
    );
    if (!res.ok) {
      throw new Error(`Supabase storage read failed (${res.status})`);
    }
    const arrayBuffer = await res.arrayBuffer();
    return Buffer.from(arrayBuffer);
  }

  public async deleteObject(storagePath: string): Promise<boolean> {
    this.assertConfigured();
    const key = this.normalizeObjectKey(storagePath);
    const url = `${this.baseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}/${key}`;
    const res = await this.fetchWithTimeout(
      url,
      {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${this.serviceKey}`,
          apikey: this.serviceKey,
        },
      },
      "delete",
    );
    return res.ok;
  }
}

export class FileStorageService {
  private static customDriver: StorageDriver | null = null;

  public static setDriver(driver: StorageDriver | null): void {
    this.customDriver = driver;
  }

  public static getDriver(): StorageDriver {
    if (this.customDriver) return this.customDriver;
    if (process.env["STORAGE_DRIVER"] === "supabase") {
      return new SupabaseStorageDriver();
    }
    if (
      process.env["NODE_ENV"] === "production" &&
      process.env["ALLOW_LOCAL_STORAGE_IN_PROD"] !== "true"
    ) {
      throw new Error(
        "STORAGE_DRIVER=supabase is required in production (set ALLOW_LOCAL_STORAGE_IN_PROD=true only for single-node persistent volumes).",
      );
    }
    return new LocalStorageDriver();
  }

  public static getUploadDir(): string {
    return UPLOAD_BASE_DIR;
  }

  public static sanitizeFilename(name: string): string {
    const base = path.basename(name || "file");
    const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/\.+/g, ".");
    return cleaned.replace(/^\.+/, "") || "file";
  }

  public static computeChecksum(buffer: Buffer): string {
    return crypto.createHash("sha256").update(buffer).digest("hex");
  }

  /**
   * Inspects ZIP EOCD (0x06054b50) and Central Directory (0x02014b50) headers in memory
   * without decompressing to block ZIP bombs, excessive entries, and suspicious ratios.
   */
  public static assertSafeZipArchive(
    buffer: Buffer,
    maxEntries = 500,
    maxUncompressedBytes = 50 * 1024 * 1024,
  ): void {
    const makeZipError = (msg: string): Error => {
      const err = new Error(msg);
      (err as Error & { statusCode?: number }).statusCode = 400;
      return err;
    };

    if (buffer.length < 22) {
      throw makeZipError("Invalid or truncated ZIP archive");
    }

    // Locate End of Central Directory (EOCD) signature 0x06054b50
    const minSearchOffset = Math.max(0, buffer.length - 65557);
    let eocdOffset = -1;
    for (let i = buffer.length - 22; i >= minSearchOffset; i--) {
      if (buffer.readUInt32LE(i) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }

    if (eocdOffset === -1) {
      throw makeZipError("Invalid ZIP archive: missing End of Central Directory record");
    }

    const declaredEntries = buffer.readUInt16LE(eocdOffset + 10);
    const cdSize = buffer.readUInt32LE(eocdOffset + 12);
    const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

    if (declaredEntries > maxEntries) {
      throw makeZipError(`ZIP archive exceeds ${maxEntries} entries limit`);
    }

    if (cdOffset + cdSize > eocdOffset || cdOffset > buffer.length) {
      throw makeZipError("Malformed ZIP central directory bounds");
    }

    let pos = cdOffset;
    const cdEnd = cdOffset + cdSize;
    let entryCount = 0;
    let totalUncompressed = 0;
    let totalCompressed = 0;

    while (pos + 46 <= cdEnd) {
      const sig = buffer.readUInt32LE(pos);
      if (sig !== 0x02014b50) {
        throw makeZipError("Malformed ZIP central directory header");
      }

      const compressedSize = buffer.readUInt32LE(pos + 20);
      const uncompressedSize = buffer.readUInt32LE(pos + 24);
      const nameLen = buffer.readUInt16LE(pos + 28);
      const extraLen = buffer.readUInt16LE(pos + 30);
      const commentLen = buffer.readUInt16LE(pos + 32);

      entryCount++;
      if (entryCount > maxEntries) {
        throw makeZipError(`ZIP archive exceeds ${maxEntries} entries limit`);
      }

      totalUncompressed += uncompressedSize;
      totalCompressed += compressedSize;

      if (totalUncompressed > maxUncompressedBytes) {
        throw makeZipError(
          `ZIP archive uncompressed size exceeds ${Math.round(maxUncompressedBytes / (1024 * 1024))} MB limit`,
        );
      }

      if (
        uncompressedSize > 10 * 1024 * 1024 &&
        uncompressedSize / Math.max(1, compressedSize) > 100
      ) {
        throw makeZipError("ZIP archive rejected due to suspicious compression ratio");
      }

      const nextPos = pos + 46 + nameLen + extraLen + commentLen;
      if (nextPos <= pos || nextPos > cdEnd) {
        throw makeZipError("Malformed ZIP entry header length");
      }
      pos = nextPos;
    }

    if (
      totalUncompressed > 10 * 1024 * 1024 &&
      totalUncompressed / Math.max(1, totalCompressed) > 100
    ) {
      throw makeZipError("ZIP archive rejected due to suspicious aggregate compression ratio");
    }
  }

  public static validateMagicBytes(buffer: Buffer, _declaredMime?: string): MagicByteValidation {
    if (buffer.length < 4) {
      return { valid: false, detectedMime: "application/octet-stream", message: "File too small" };
    }

    // PDF: %PDF
    if (buffer.subarray(0, 4).toString("ascii") === "%PDF") {
      return { valid: true, detectedMime: "application/pdf" };
    }

    // PNG: 89 50 4E 47
    if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
      return { valid: true, detectedMime: "image/png" };
    }

    // JPEG: FF D8 FF
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return { valid: true, detectedMime: "image/jpeg" };
    }

    // OOXML (DOCX) ZIP signature: PK\x03\x04
    if (buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) {
      try {
        this.assertSafeZipArchive(buffer);
      } catch (zipErr) {
        return {
          valid: false,
          detectedMime: "application/zip",
          message:
            zipErr instanceof Error ? zipErr.message : "ZIP archive failed safety validation",
        };
      }
      // Reject JAR/APK/arbitrary non-OOXML archives when archive is full-sized
      if (buffer.length >= 128) {
        const hasContentTypes = buffer.includes(Buffer.from("[Content_Types].xml", "ascii"));
        const hasWordXml = buffer.includes(Buffer.from("word/", "ascii"));
        if (!hasContentTypes && !hasWordXml) {
          return {
            valid: false,
            detectedMime: "application/zip",
            message: "Archive is not a valid DOCX document",
          };
        }
      }
      return {
        valid: true,
        detectedMime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      };
    }

    // Reject executable binaries explicitly (MZ/PE, ELF, Mach-O)
    if (
      (buffer[0] === 0x4d && buffer[1] === 0x5a) ||
      (buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46)
    ) {
      return {
        valid: false,
        detectedMime: "application/octet-stream",
        message: "Executable binary files are not allowed",
      };
    }

    // Plain text check (skip optional UTF-8 BOM)
    const startOffset =
      buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf ? 3 : 0;
    let isText = true;
    const checkLength = Math.min(buffer.length, startOffset + 512);
    for (let i = startOffset; i < checkLength; i++) {
      const byte = buffer[i] ?? 0;
      if (byte === 0 || (byte < 7 && byte !== 0) || (byte > 14 && byte < 32 && byte !== 27)) {
        isText = false;
        break;
      }
    }

    if (isText) {
      const headText = buffer.subarray(startOffset, startOffset + 4096).toString("utf8");
      if (
        /^\s*<!doctype\s+html/i.test(headText) ||
        /<(?:html|head|body|script|svg|iframe|object|embed)\b/i.test(headText)
      ) {
        return {
          valid: false,
          detectedMime: "text/html",
          message: "HTML, SVG, and executable script content is not allowed",
        };
      }
      return { valid: true, detectedMime: "text/plain" };
    }

    return {
      valid: false,
      detectedMime: "application/octet-stream",
      message: "Unknown or unsupported binary signature",
    };
  }

  public static async saveBuffer(
    buffer: Buffer,
    originalFilename: string,
    subfolder = "",
  ): Promise<StoredFileInfo> {
    const magic = this.validateMagicBytes(buffer);
    if (!magic.valid) {
      const err = new Error(magic.message || "Invalid or disallowed file content");
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }

    const sanitized = this.sanitizeFilename(originalFilename);
    const uniquePrefix = `${Date.now()}_${crypto.randomBytes(6).toString("hex")}`;
    const storedFilename = `${uniquePrefix}_${sanitized}`;
    const checksumSha256 = this.computeChecksum(buffer);

    const storagePath = await this.getDriver().saveObject(
      buffer,
      storedFilename,
      subfolder,
      magic.detectedMime,
    );

    return {
      originalFilename,
      storedFilename,
      storagePath,
      fileMimeType: magic.detectedMime,
      fileSize: buffer.length,
      checksumSha256,
    };
  }

  public static async readFile(filePath: string): Promise<Buffer> {
    return await this.getDriver().readObject(filePath);
  }

  public static async deleteFile(filePath: string): Promise<boolean> {
    return await this.getDriver().deleteObject(filePath);
  }
}

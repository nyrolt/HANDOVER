import fs from "fs";
import path from "path";
import crypto from "crypto";

const UPLOAD_BASE_DIR = path.resolve(process.cwd(), "uploads", "submissions");

// Ensure upload directory exists
if (!fs.existsSync(UPLOAD_BASE_DIR)) {
  fs.mkdirSync(UPLOAD_BASE_DIR, { recursive: true });
}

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

export class LocalStorageDriver implements StorageDriver {
  public async saveObject(
    buffer: Buffer,
    storedFilename: string,
    subfolder: string,
    _contentType: string,
  ): Promise<string> {
    const targetDir = subfolder ? path.join(UPLOAD_BASE_DIR, subfolder) : UPLOAD_BASE_DIR;
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }
    const storagePath = path.join(targetDir, storedFilename);
    await fs.promises.writeFile(storagePath, buffer);
    return storagePath;
  }

  public async readObject(filePath: string): Promise<Buffer> {
    const resolved = path.resolve(filePath);
    if (!resolved.startsWith(UPLOAD_BASE_DIR)) {
      throw new Error("Directory traversal attempt detected");
    }
    return await fs.promises.readFile(resolved);
  }

  public async deleteObject(filePath: string): Promise<boolean> {
    try {
      const resolved = path.resolve(filePath);
      if (!resolved.startsWith(UPLOAD_BASE_DIR)) return false;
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

  constructor(
    baseUrl = process.env.SUPABASE_URL || "",
    serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "",
    bucket = process.env.SUPABASE_STORAGE_BUCKET || "handover-submissions",
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.serviceKey = serviceKey;
    this.bucket = bucket;
  }

  private assertConfigured(): void {
    if (!this.baseUrl || !this.serviceKey) {
      throw new Error("SupabaseStorageDriver requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
    }
  }

  private buildObjectKey(storedFilename: string, subfolder: string): string {
    const cleanSub = subfolder.replace(/^\/+|\/+$/g, "");
    return cleanSub ? `${cleanSub}/${storedFilename}` : storedFilename;
  }

  private normalizeObjectKey(storagePath: string): string {
    const prefix = `supabase://${this.bucket}/`;
    const key = storagePath.startsWith(prefix) ? storagePath.slice(prefix.length) : storagePath;
    if (!key || key.includes("..")) {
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
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.serviceKey}`,
        apikey: this.serviceKey,
        "Content-Type": contentType || "application/octet-stream",
        "x-upsert": "false",
      },
      body: new Uint8Array(buffer),
    });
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
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${this.serviceKey}`,
        apikey: this.serviceKey,
      },
    });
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
    const res = await fetch(url, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${this.serviceKey}`,
        apikey: this.serviceKey,
      },
    });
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
    if (process.env.STORAGE_DRIVER === "supabase") {
      return new SupabaseStorageDriver();
    }
    return new LocalStorageDriver();
  }
  public static getUploadDir(): string {
    return UPLOAD_BASE_DIR;
  }

  /**
   * Sanitizes filename to prevent directory traversal or invalid characters.
   */
  public static sanitizeFilename(name: string): string {
    return name.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/\.+/g, ".");
  }

  /**
   * Computes SHA-256 checksum of a buffer.
   */
  public static computeChecksum(buffer: Buffer): string {
    return crypto.createHash("sha256").update(buffer).digest("hex");
  }

  /**
   * Inspects magic bytes of a buffer to verify true file format.
   */
  public static validateMagicBytes(buffer: Buffer, declaredMime?: string): MagicByteValidation {
    if (buffer.length < 4) {
      return { valid: false, detectedMime: "application/octet-stream", message: "File too small" };
    }

    // PDF magic bytes: %PDF- (25 50 44 46)
    if (buffer.subarray(0, 4).toString() === "%PDF") {
      return { valid: true, detectedMime: "application/pdf" };
    }

    // PNG magic bytes: \x89PNG\r\n\x1a\n (89 50 4E 47)
    if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
      return { valid: true, detectedMime: "image/png" };
    }

    // JPEG magic bytes: \xFF\xD8\xFF
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return { valid: true, detectedMime: "image/jpeg" };
    }

    // ZIP / DOCX / XLSX magic bytes: PK\x03\x04 (50 4B 03 04)
    if (buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) {
      // DOCX is a zip archive
      return {
        valid: true,
        detectedMime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      };
    }

    // Plain text check (printable ASCII / UTF-8)
    let isText = true;
    const checkLength = Math.min(buffer.length, 512);
    for (let i = 0; i < checkLength; i++) {
      const byte = buffer[i];
      if (byte === 0 || (byte < 7 && byte !== 0) || (byte > 14 && byte < 32 && byte !== 27)) {
        isText = false;
        break;
      }
    }

    if (isText) {
      const headText = buffer.subarray(0, 4096).toString("utf8");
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
      valid: declaredMime ? declaredMime === "application/octet-stream" : false,
      detectedMime: "application/octet-stream",
      message: "Unknown or unsupported binary signature",
    };
  }

  /**
   * Saves buffer to configured storage driver (local or private Supabase Storage).
   */
  public static async saveBuffer(
    buffer: Buffer,
    originalFilename: string,
    subfolder = "",
  ): Promise<StoredFileInfo> {
    const sanitized = this.sanitizeFilename(originalFilename);
    const uniquePrefix = `${Date.now()}_${crypto.randomBytes(6).toString("hex")}`;
    const storedFilename = `${uniquePrefix}_${sanitized}`;

    const checksumSha256 = this.computeChecksum(buffer);
    const magic = this.validateMagicBytes(buffer);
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

  /**
   * Reads a stored file by path safely.
   */
  public static async readFile(filePath: string): Promise<Buffer> {
    return await this.getDriver().readObject(filePath);
  }

  /**
   * Deletes a stored file safely.
   */
  public static async deleteFile(filePath: string): Promise<boolean> {
    return await this.getDriver().deleteObject(filePath);
  }
}

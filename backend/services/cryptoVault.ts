import crypto from "crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;

function getEncryptionKey(): Buffer {
  const raw =
    process.env["DATA_ENCRYPTION_KEY"] ||
    process.env["SUPABASE_SERVICE_ROLE_KEY"] ||
    "handover-local-dev-encryption-key-do-not-use-in-prod";
  return crypto.createHash("sha256").update(raw, "utf8").digest();
}

/**
 * Encrypts plaintext at rest using AES-256-GCM with a random 96-bit IV.
 * Output format: v1:<iv_hex>:<tag_hex>:<ciphertext_hex>
 */
export function encryptAtRest(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Decrypts AES-256-GCM ciphertext produced by encryptAtRest().
 */
export function decryptAtRest(payload: string): string {
  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Invalid encrypted payload format");
  }
  const key = getEncryptionKey();
  const iv = Buffer.from(parts[1]!, "hex");
  const tag = Buffer.from(parts[2]!, "hex");
  const ciphertext = Buffer.from(parts[3]!, "hex");
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

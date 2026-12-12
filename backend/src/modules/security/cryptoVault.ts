import crypto from "crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const REQUIRED_KEY_BYTES = 32;

function decodeStrictKey(raw: string, label: string): Buffer {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  const b64 = Buffer.from(trimmed, "base64");
  if (
    b64.length === REQUIRED_KEY_BYTES &&
    b64.toString("base64").replace(/=+$/, "") === trimmed.replace(/=+$/, "")
  ) {
    return b64;
  }
  throw new Error(
    `${label} must be an exact 32-byte key encoded as 64 hex characters or 44-char base64.`,
  );
}

function getActiveKeyVersion(): string {
  return (process.env["VAULT_KEY_VERSION"] || "k1").trim() || "k1";
}

let cachedActiveVault: { cacheKey: string; buffer: Buffer } | null = null;
let cachedLegacyVault: { raw: string; map: Record<string, Buffer> } | null = null;

function parseLegacyKeyMap(): Record<string, Buffer> {
  const raw = process.env["VAULT_LEGACY_KEYS"];
  if (!raw) return {};
  if (cachedLegacyVault && cachedLegacyVault.raw === raw) {
    return cachedLegacyVault.map;
  }
  const parsed = JSON.parse(raw) as Record<string, string>;
  const map: Record<string, Buffer> = {};
  for (const [ver, encoded] of Object.entries(parsed)) {
    map[ver] = decodeStrictKey(encoded, `VAULT_LEGACY_KEYS.${ver}`);
  }
  cachedLegacyVault = { raw, map };
  return map;
}

/**
 * Validates VAULT_ENCRYPTION_KEY on server startup (memoized per env configuration).
 * In production (NODE_ENV === "production"), fails fast if missing or not exactly 32 bytes.
 */
export function validateVaultKeyConfig(): Buffer {
  const envKey = process.env["VAULT_ENCRYPTION_KEY"] || process.env["DATA_ENCRYPTION_KEY"] || "";
  const isProd = process.env["NODE_ENV"] === "production";
  const devSeed =
    process.env["SUPABASE_SERVICE_ROLE_KEY"] || "handover-non-prod-dev-vault-key-material";
  const cacheKey = `${isProd ? "prod" : "dev"}:${envKey}:${isProd ? "" : devSeed}`;

  if (cachedActiveVault && cachedActiveVault.cacheKey === cacheKey) {
    return cachedActiveVault.buffer;
  }

  let resolved: Buffer;
  if (envKey.trim().length > 0) {
    resolved = decodeStrictKey(envKey, "VAULT_ENCRYPTION_KEY");
  } else if (isProd) {
    throw new Error(
      "FATAL: VAULT_ENCRYPTION_KEY is required in production and must be an exact 32-byte (64 hex or base64) key.",
    );
  } else {
    // Non-production deterministic dev key derived strictly outside production
    resolved = crypto.createHash("sha256").update(devSeed, "utf8").digest();
  }

  cachedActiveVault = { cacheKey, buffer: resolved };
  return resolved;
}

function resolveKeyForVersion(version?: string): Buffer {
  const activeVersion = getActiveKeyVersion();
  if (!version || version === activeVersion) {
    return validateVaultKeyConfig();
  }
  const legacyMap = parseLegacyKeyMap();
  if (legacyMap[version]) {
    return legacyMap[version]!;
  }
  throw new Error(`No vault encryption key configured for keyVersion "${version}"`);
}

/**
 * Encrypts plaintext at rest using AES-256-GCM with a random 96-bit IV and keyVersion metadata.
 * Output format: v2:<keyVersion>:<iv_hex>:<tag_hex>:<ciphertext_hex>
 */
export function encryptAtRest(plaintext: string): string {
  const keyVersion = getActiveKeyVersion();
  const key = validateVaultKeyConfig();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v2:${keyVersion}:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Decrypts AES-256-GCM ciphertext produced by encryptAtRest() (supports both v2 keyVersion and legacy v1).
 */
export function decryptAtRest(payload: string): string {
  const parts = payload.split(":");
  let key: Buffer;
  let ivHex: string;
  let tagHex: string;
  let cipherHex: string;

  if (parts.length === 5 && parts[0] === "v2") {
    key = resolveKeyForVersion(parts[1]);
    ivHex = parts[2]!;
    tagHex = parts[3]!;
    cipherHex = parts[4]!;
  } else if (parts.length === 4 && parts[0] === "v1") {
    key = validateVaultKeyConfig();
    ivHex = parts[1]!;
    tagHex = parts[2]!;
    cipherHex = parts[3]!;
  } else {
    throw new Error("Invalid encrypted payload format");
  }

  const iv = Buffer.from(ivHex, "hex");
  const tag = Buffer.from(tagHex, "hex");
  const ciphertext = Buffer.from(cipherHex, "hex");
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

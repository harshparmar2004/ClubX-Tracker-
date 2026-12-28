import crypto from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12; // 96-bit recommended nonce for GCM
const AUTH_TAG_LENGTH = 16;
const PAYLOAD_PREFIX = "enc:v1:";
const KNOWN_EXAMPLE_KEYS = new Set([
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  "replace-with-64-hex-chars",
]);

/**
 * Validates whether ENCRYPTION_KEY is configured and production-safe.
 */
export function getEncryptionKeyStatus(): {
  configured: boolean;
  isPlaceholder: boolean;
  productionSafe: boolean;
} {
  const raw = (process.env.ENCRYPTION_KEY || "").trim();
  const configured = raw.length >= 32;
  const isPlaceholder = KNOWN_EXAMPLE_KEYS.has(raw.toLowerCase());
  const isDemo = process.env.USE_DEMO_DATA === "true";
  const isProd = process.env.NODE_ENV === "production";
  const productionSafe = configured && (!isPlaceholder || isDemo || !isProd);
  return { configured, isPlaceholder, productionSafe };
}

/**
 * Derives a 32-byte key from ENCRYPTION_KEY env variable.
 * Accepts either a 64-character hex string (32 raw bytes) or a base64 32-byte key,
 * or deterministically hashes a passphrase with SHA-256 if >= 32 chars.
 * In production (non-demo), refuses the known `.env.example` placeholder key.
 */
function getEncryptionKey(): Buffer {
  const raw = process.env.ENCRYPTION_KEY;
  if (!raw || raw.trim().length < 32) {
    throw new Error(
      "ENCRYPTION_KEY environment variable must be set (64 hex chars or 32+ char secret)."
    );
  }
  const trimmed = raw.trim();
  if (
    process.env.NODE_ENV === "production" &&
    process.env.USE_DEMO_DATA !== "true" &&
    KNOWN_EXAMPLE_KEYS.has(trimmed.toLowerCase())
  ) {
    throw new Error(
      "Refusing to run in production with the placeholder ENCRYPTION_KEY from .env.example. Generate a unique 64-char hex key in Render Environment Variables."
    );
  }
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  const b64 = Buffer.from(trimmed, "base64");
  if (b64.length === 32) {
    return b64;
  }
  return crypto.createHash("sha256").update(trimmed, "utf8").digest();
}

/**
 * Encrypts a UTF-8 plaintext string using AES-256-GCM.
 * Returns `enc:v1:<iv_b64>:<tag_b64>:<ciphertext_b64>`.
 */
export function encryptSecret(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${PAYLOAD_PREFIX}${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

/**
 * Decrypts a payload produced by `encryptSecret`.
 */
export function decryptSecret(payload: string): string {
  if (!payload.startsWith(PAYLOAD_PREFIX)) {
    throw new Error("Invalid encrypted secret format");
  }
  const body = payload.slice(PAYLOAD_PREFIX.length);
  const parts = body.split(":");
  if (parts.length !== 3) {
    throw new Error("Malformed encrypted secret payload");
  }
  const [ivB64, tagB64, dataB64] = parts;
  const key = getEncryptionKey();
  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  const encrypted = Buffer.from(dataB64, "base64");

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([
    decipher.update(encrypted),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

/**
 * Masks a sensitive secret for safe display (never exposes full plaintext).
 */
export function maskSecret(secret: string | null | undefined): string {
  if (!secret) return "";
  if (secret.length <= 8) return "••••••••";
  return `${secret.slice(0, 4)}••••••••••••${secret.slice(-4)}`;
}

/**
 * Non-reversible short SHA-256 fingerprint for tracking token rotation in logs/UI
 * without revealing a single character of the real access token.
 */
export function computeTokenFingerprint(token: string): string {
  const digest = crypto
    .createHash("sha256")
    .update(token.trim(), "utf8")
    .digest("hex");
  return `sha256:${digest.slice(0, 10)}`;
}

/**
 * Scrubs Meta/Instagram access tokens, client secrets, Bearer headers, query params,
 * and AES-256-GCM ciphertexts from any log line or error string so secrets NEVER leak.
 */
export function redactSecrets(input: string | null | undefined): string {
  if (!input) return "";
  return input
    .replace(/\b(EAA|IGAA|IGQV)[A-Za-z0-9_-]{16,}\b/g, "[REDACTED_TOKEN]")
    .replace(/enc:v1:[A-Za-z0-9+/=:-]+/g, "[REDACTED_CIPHERTEXT]")
    .replace(/scrypt:v1:[A-Za-z0-9:]+/g, "[REDACTED_PASSWORD_HASH]")
    .replace(/(access_token|client_secret|token)=([^&\s"']+)/gi, "$1=[REDACTED]")
    .replace(/(Authorization:\s*Bearer\s+)[^\s"']+/gi, "$1[REDACTED]")
    .replace(/(Bearer\s+)(EAA|IGAA|IGQV)[^\s"']+/gi, "$1[REDACTED]");
}

const PASSWORD_HASH_PREFIX = "scrypt:v1:";

/**
 * Hashes a user password with a random 16-byte salt using Node's native scrypt.
 * Format: `scrypt:v1:<salt_hex>:<derived_key_hex>`.
 */
export function hashPassword(plaintext: string): string {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(plaintext, salt, 64, {
    N: 16384,
    r: 8,
    p: 1,
  });
  return `${PASSWORD_HASH_PREFIX}${salt.toString("hex")}:${derived.toString("hex")}`;
}

/**
 * Verifies a plaintext password against a stored `scrypt:v1:` hash using
 * constant-time comparison.
 */
export function verifyPassword(
  plaintext: string,
  storedHash: string | null | undefined
): boolean {
  if (!storedHash || !storedHash.startsWith(PASSWORD_HASH_PREFIX)) {
    return false;
  }
  const body = storedHash.slice(PASSWORD_HASH_PREFIX.length);
  const parts = body.split(":");
  if (parts.length !== 2) return false;
  const [saltHex, keyHex] = parts;
  try {
    const salt = Buffer.from(saltHex, "hex");
    const expected = Buffer.from(keyHex, "hex");
    if (salt.length < 8 || expected.length !== 64) return false;
    const derived = crypto.scryptSync(plaintext, salt, 64, {
      N: 16384,
      r: 8,
      p: 1,
    });
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/**
 * Timing-safe string comparison for CRON_SECRET and HMAC verification.
 */
export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Creates a short-lived HMAC-signed state token for OAuth CSRF protection
 * or signed local demo session cookies.
 */
export function signToken(
  payload: Record<string, unknown>,
  ttlSeconds = 600
): string {
  const key = getEncryptionKey();
  const data = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
    nonce: crypto.randomBytes(8).toString("hex"),
  };
  const encoded = Buffer.from(JSON.stringify(data), "utf8").toString(
    "base64url"
  );
  const sig = crypto
    .createHmac("sha256", key)
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySignedToken<T extends Record<string, unknown>>(
  token: string
): T | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const key = getEncryptionKey();
    const expected = crypto
      .createHmac("sha256", key)
      .update(encoded)
      .digest("base64url");
    if (!safeEqual(sig, expected)) return null;
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as T & { exp?: number };
    if (
      typeof parsed.exp !== "number" ||
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Verifies CRON_SECRET from Authorization Bearer header or x-cron-secret header.
 */
export function verifyCronRequest(request: Request): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected) return false;

  const authHeader = request.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (safeEqual(token, expected)) return true;
  }
  const cronHeader = request.headers.get("x-cron-secret");
  if (cronHeader && safeEqual(cronHeader.trim(), expected)) {
    return true;
  }
  return false;
}

import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
} from "crypto";

/**
 * Encryption at rest for user data (amounts, categories, merchants, goals).
 *
 * AES-256-GCM with a random IV per value. The key comes from the
 * DATA_ENCRYPTION_KEY env var (32 random bytes, base64 or hex). Losing the key
 * makes the stored data unreadable, so keep a copy outside the server.
 *
 * Stored format: "enc:v1:<iv>:<tag>:<ciphertext>" (base64url parts). Values
 * written before encryption was turned on are read as they are, so the bot
 * keeps working until the migration has rewritten them.
 */

const PREFIX = "enc:v1:";
const IV_BYTES = 12;
export const DATA_ENCRYPTION_KEY_ENV = "DATA_ENCRYPTION_KEY";

interface DerivedKeys {
  encryption: Uint8Array;
  index: Uint8Array;
}

let cachedKeys: { raw: string; keys: DerivedKeys } | null = null;

const parseRawKey = (raw: string): Buffer => {
  const value = raw.trim();
  const bytes = /^[0-9a-fA-F]{64}$/.test(value)
    ? Buffer.from(value, "hex")
    : Buffer.from(value, "base64");

  if (bytes.length !== 32) {
    throw new Error(
      `${DATA_ENCRYPTION_KEY_ENV} must be 32 random bytes in base64 or hex. ` +
        `Generate one with: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`,
    );
  }

  return bytes;
};

const getKeys = (): DerivedKeys => {
  const raw = process.env[DATA_ENCRYPTION_KEY_ENV];

  if (!raw) {
    throw new Error(
      `${DATA_ENCRYPTION_KEY_ENV} is not set. The bot encrypts user data and cannot start without it.`,
    );
  }

  if (cachedKeys?.raw === raw) {
    return cachedKeys.keys;
  }

  const master = Uint8Array.from(parseRawKey(raw));
  const derive = (info: string) =>
    new Uint8Array(hkdfSync("sha256", master, new Uint8Array(0), info, 32));
  const keys = {
    encryption: derive("savings-sage/field-encryption/v1"),
    index: derive("savings-sage/lookup-index/v1"),
  };

  cachedKeys = { raw, keys };
  return keys;
};

/** Throws at startup when the key is missing or malformed. */
export const assertDataEncryptionConfigured = () => {
  getKeys();
};

export const isEncrypted = (value: unknown): value is string =>
  typeof value === "string" && value.startsWith(PREFIX);

export const encryptString = (plain: string): string => {
  const iv = Uint8Array.from(randomBytes(IV_BYTES));
  const cipher = createCipheriv("aes-256-gcm", getKeys().encryption, iv);
  const content = Buffer.concat([
    Uint8Array.from(cipher.update(plain, "utf8")),
    Uint8Array.from(cipher.final()),
  ]);
  const tag = cipher.getAuthTag();

  return [
    PREFIX.slice(0, -1),
    Buffer.from(iv).toString("base64url"),
    tag.toString("base64url"),
    content.toString("base64url"),
  ].join(":");
};

export const decryptString = (value: string): string => {
  if (!isEncrypted(value)) {
    throw new Error("Value is not encrypted");
  }

  const [ivPart, tagPart, contentPart] = value.slice(PREFIX.length).split(":");

  if (ivPart == null || tagPart == null || contentPart == null) {
    throw new Error("Malformed encrypted value");
  }

  const decipher = createDecipheriv(
    "aes-256-gcm",
    getKeys().encryption,
    Uint8Array.from(Buffer.from(ivPart, "base64url")),
  );
  decipher.setAuthTag(Uint8Array.from(Buffer.from(tagPart, "base64url")));

  return Buffer.concat([
    Uint8Array.from(
      decipher.update(Uint8Array.from(Buffer.from(contentPart, "base64url"))),
    ),
    Uint8Array.from(decipher.final()),
  ]).toString("utf8");
};

/** Encrypts any JSON value (number, string, object). */
export const encryptValue = (value: unknown): string =>
  encryptString(JSON.stringify(value));

/** Decrypts a value from encryptValue; a legacy plain value is returned as is. */
export const decryptValue = <T>(value: unknown): T => {
  if (!isEncrypted(value)) {
    return value as T;
  }

  return JSON.parse(decryptString(value)) as T;
};

/**
 * Keyed hash for looking a value up without storing it in the clear
 * (e.g. "which category did this merchant get last time").
 */
export const lookupHash = (value: string): string =>
  createHmac("sha256", getKeys().index).update(value).digest("base64url");

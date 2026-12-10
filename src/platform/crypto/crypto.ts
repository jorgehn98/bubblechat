import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { getEnv } from "@/platform/config/env";

// Decision 0015: AES-256-GCM, tokens `v1:<iv>:<tag>:<ct>`, each part base64url.
const VERSION = "v1";
const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const BASE64URL = /^[A-Za-z0-9_-]*$/;

/**
 * Every failure to decrypt: unknown version, malformed token, tampering, wrong
 * AAD or wrong key. One message and no cause, so the error says nothing about
 * which check failed and never carries the token or the plaintext.
 */
export class DecryptError extends Error {
  constructor() {
    super("decryption failed");
    this.name = "DecryptError";
  }
}

// The AAD names where the secret lives (e.g. `led_forms:<botId>:header:<name>`),
// so a ciphertext copied to another row or field does not decrypt. A missing
// AAD is a bug in the caller, not bad data.
function assertAad(aad: unknown): asserts aad is string {
  if (typeof aad !== "string" || aad === "") throw new TypeError("aad must be a non-empty string");
}

// Buffer.from(…, "base64url") skips invalid characters and ignores trailing
// bits; only the canonical encoding of the decoded bytes is accepted.
function decodePart(part: string): Buffer | undefined {
  if (!BASE64URL.test(part)) return undefined;
  const bytes = Buffer.from(part, "base64url");
  return bytes.toString("base64url") === part ? bytes : undefined;
}

/** Encrypts with an explicit 32-byte key. Internal seam for tests; callers use `encrypt`. */
export function encryptWithKey(key: Buffer, plaintext: string, aad: string): string {
  assertAad(aad);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, ...[iv, tag, ciphertext].map((part) => part.toString("base64url"))].join(":");
}

/** Decrypts with an explicit 32-byte key. Internal seam for tests; callers use `decrypt`. */
export function decryptWithKey(key: Buffer, token: string, aad: string): string {
  assertAad(aad);
  if (typeof token !== "string") throw new DecryptError();
  const parts = token.split(":");
  if (parts.length !== 4 || parts[0] !== VERSION) throw new DecryptError();
  const [iv, tag, ciphertext] = parts.slice(1).map(decodePart);
  if (iv?.length !== IV_BYTES || tag?.length !== TAG_BYTES || !ciphertext) throw new DecryptError();

  // authTagLength pins the tag at 16 bytes: a truncated tag is rejected instead
  // of being checked as a shorter (weaker) one.
  const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  decipher.setAuthTag(tag);
  decipher.setAAD(Buffer.from(aad, "utf8"));
  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    throw new DecryptError();
  }
}

function secretKey(): Buffer {
  return Buffer.from(getEnv().BUBBLECHAT_SECRET_KEY, "base64");
}

/** Encrypts a secret for storage with the instance key (`BUBBLECHAT_SECRET_KEY`). */
export function encrypt(plaintext: string, aad: string): string {
  return encryptWithKey(secretKey(), plaintext, aad);
}

/** Decrypts a token produced by `encrypt` with the same AAD; throws `DecryptError` otherwise. */
export function decrypt(token: string, aad: string): string {
  return decryptWithKey(secretKey(), token, aad);
}
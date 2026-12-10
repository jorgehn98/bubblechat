import { randomBytes } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import { decryptWithKey, DecryptError, encryptWithKey } from "./crypto";
import { decrypt, encrypt } from "./index";

const key = Buffer.alloc(32, 7);
const aad = "led_forms:bot_1:header:Authorization";

vi.mock("@/platform/config/env", () => ({
  getEnv: () => ({ BUBBLECHAT_SECRET_KEY: Buffer.alloc(32, 7).toString("base64") }),
}));

// Rewrites one encoded part of a token (1 = iv, 2 = tag, 3 = ciphertext).
function editPart(token: string, index: number, change: (encoded: string) => string): string {
  const parts = token.split(":");
  parts[index] = change(parts[index]!);
  return parts.join(":");
}

// Rebuilds a token after changing the decoded bytes of one part.
const withPart = (token: string, index: number, change: (bytes: Buffer) => Buffer) =>
  editPart(token, index, (encoded) => change(Buffer.from(encoded, "base64url")).toString("base64url"));

// A 16-byte tag is 22 characters whose last one carries 4 unused bits: setting
// one of them decodes to the same bytes through a non-canonical spelling.
const BASE64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const nonCanonical = (encoded: string) =>
  encoded.slice(0, -1) + BASE64URL_ALPHABET[BASE64URL_ALPHABET.indexOf(encoded.at(-1)!) | 1];

const flipFirstBit = (bytes: Buffer) => {
  const copy = Buffer.from(bytes);
  copy[0] = copy[0]! ^ 1;
  return copy;
};

function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("crypto", () => {
  it.each([
    ["ascii", "sk-or-v1-abc123"],
    ["an empty string", ""],
    ["unicode", "contraseña € 秘密 🔑"],
    ["a long value", "x".repeat(10_000)],
  ])("round-trips %s", (_, plaintext) => {
    const token = encryptWithKey(key, plaintext, aad);
    expect(token).toMatch(/^v1:[A-Za-z0-9_-]{16}:[A-Za-z0-9_-]{22}:[A-Za-z0-9_-]*$/);
    expect(decryptWithKey(key, token, aad)).toBe(plaintext);
  });

  it("decrypts a token built independently with node:crypto (stored format is stable)", () => {
    // AES-256-GCM, key 32 × 0x07, IV 000102…0b, made outside this module.
    const token = "v1:AAECAwQFBgcICQoL:zDlBBzvz60oN52TEYgQ0Cw:a-rEH28kr3ha1Izkli0en8H_B6764Ns";
    expect(decryptWithKey(key, token, aad)).toBe("sk-or-v1-fixture ñ €");
  });

  it("uses a fresh IV, so the same input never gives the same token", () => {
    const tokens = new Set(Array.from({ length: 50 }, () => encryptWithKey(key, "same secret", aad)));
    expect(tokens.size).toBe(50);
  });

  it("encrypts and decrypts with the instance key from the environment", () => {
    const token = encrypt("sk-or-v1-env", aad);
    expect(decryptWithKey(key, token, aad)).toBe("sk-or-v1-env");
    expect(decrypt(token, aad)).toBe("sk-or-v1-env");
  });

  const token = encryptWithKey(key, "sk-or-v1-secret", aad);

  it.each([
    ["a tampered iv", withPart(token, 1, flipFirstBit), aad, key],
    ["a tampered tag", withPart(token, 2, flipFirstBit), aad, key],
    ["a tampered ciphertext", withPart(token, 3, flipFirstBit), aad, key],
    ["a truncated tag", withPart(token, 2, (tag) => tag.subarray(0, 12)), aad, key],
    ["a truncated iv", withPart(token, 1, (iv) => iv.subarray(0, 8)), aad, key],
    ["a truncated ciphertext", withPart(token, 3, (ct) => ct.subarray(0, -1)), aad, key],
    ["another field's aad", token, "led_forms:bot_1:header:X-Api-Key", key],
    ["another row's aad", token, "led_forms:bot_2:header:Authorization", key],
    ["the wrong key", token, aad, randomBytes(32)],
    ["an unknown version", token.replace(/^v1:/, "v2:"), aad, key],
    ["no version", token.slice(3), aad, key],
    ["an extra part", `${token}:AAAA`, aad, key],
    ["an empty token", "", aad, key],
    ["a padded tag", editPart(token, 2, (tag) => `${tag}==`), aad, key],
    ["standard base64 characters", editPart(token, 3, (ct) => `+/${ct}`), aad, key],
    ["a non-canonical tag encoding", editPart(token, 2, nonCanonical), aad, key],
  ])("rejects %s", (_, candidate, candidateAad, candidateKey) => {
    expect(() => decryptWithKey(candidateKey, candidate, candidateAad)).toThrow(DecryptError);
  });

  it("fails every case with the same opaque error", () => {
    const errors = [
      thrown(() => decryptWithKey(key, withPart(token, 3, flipFirstBit), aad)),
      thrown(() => decryptWithKey(key, token, "other")),
      thrown(() => decryptWithKey(randomBytes(32), token, aad)),
      thrown(() => decryptWithKey(key, "v2:x:y:z", aad)),
      thrown(() => decryptWithKey(key, "garbage", aad)),
    ];
    for (const error of errors) {
      expect(error).toBeInstanceOf(DecryptError);
      expect((error as Error).message).toBe("decryption failed");
      expect((error as Error).cause).toBeUndefined();
      expect(String((error as Error).stack)).not.toContain(token);
      expect(String((error as Error).stack)).not.toContain("sk-or-v1-secret");
    }
  });

  it.each([
    ["empty", ""],
    ["not a string", undefined as unknown as string],
  ])("treats an aad that is %s as a programming error", (_, badAad) => {
    expect(() => encryptWithKey(key, "secret", badAad)).toThrow(TypeError);
    expect(() => decryptWithKey(key, token, badAad)).toThrow(TypeError);
  });
});
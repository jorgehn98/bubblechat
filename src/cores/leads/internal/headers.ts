import { z } from "zod";

import { decrypt, encrypt } from "@/platform/crypto";
import { InvalidInputError } from "@/platform/domain";

import type { StoredHeader } from "./fields";

export const MAX_HEADERS = 10;
export const MAX_HEADER_NAME_CHARS = 64;
export const MAX_HEADER_VALUE_CHARS = 1000;

// RFC 9110 token.
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
// Visible ASCII and spaces: Node refuses anything above U+00FF and a CR, LF or NUL is header injection.
const VALUE = /^[\x20-\x7e]+$/;

// What outbound refuses (framing and hop-by-hop headers, `Proxy-*`) plus what the delivery sets itself.
const RESERVED = new Set([
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "te",
  "upgrade",
  "trailer",
  "content-type",
  "idempotency-key",
]);

const isReserved = (name: string) => RESERVED.has(name.toLowerCase()) || name.toLowerCase().startsWith("proxy-");

export const headerInputSchema = z.strictObject({
  name: z.string().trim().min(1, "required").max(MAX_HEADER_NAME_CHARS, "too_long").regex(TOKEN, "invalid"),
  /** Absent or empty on a secret keeps the stored one. */
  value: z.string().max(MAX_HEADER_VALUE_CHARS, "too_long").optional(),
  secret: z.boolean(),
});

export type HeaderInput = z.input<typeof headerInputSchema>;

export const headersInputSchema = z
  .array(headerInputSchema)
  .max(MAX_HEADERS, "too_many")
  .superRefine((headers, context) => {
    const seen = new Set<string>();
    headers.forEach(({ name }, index) => {
      if (isReserved(name)) context.addIssue({ code: "custom", message: "forbidden", path: [index, "name"] });
      else if (seen.has(name.toLowerCase())) context.addIssue({ code: "custom", message: "duplicate", path: [index, "name"] });
      seen.add(name.toLowerCase());
    });
  });

/**
 * The AAD ties a ciphertext to its bot and header. The name is lowercased because header names are
 * case-insensitive: renaming `X-Token` to `x-token` keeps the stored secret readable (LED-D5).
 */
export const headerAad = (botId: string, name: string) => `led_forms:${botId}:header:${name.toLowerCase()}`;

/**
 * The headers to store: a secret with a new value is encrypted, a secret without one keeps the
 * ciphertext of the stored secret of the same name (any case), and anything else is `required`.
 */
export function toStoredHeaders(botId: string, input: readonly HeaderInput[], previous: readonly StoredHeader[]): StoredHeader[] {
  const errors: Record<string, string> = {};
  const stored = input.map(({ name, value, secret }, index): StoredHeader => {
    const text = value?.trim() ?? "";
    if (text !== "" && !VALUE.test(text)) errors[`headers.${index}.value`] = "invalid";
    if (!secret) {
      if (text === "") errors[`headers.${index}.value`] ??= "required";
      return { name, secret: false, value: text };
    }
    if (text !== "") return { name, secret: true, valueEnc: errors[`headers.${index}.value`] ? "" : encrypt(text, headerAad(botId, name)) };
    // No new value: the stored secret of the same name stays as it is.
    const kept = previous.find((header) => header.secret && header.name.toLowerCase() === name.toLowerCase());
    if (!kept?.valueEnc) errors[`headers.${index}.value`] = "required";
    return { name, secret: true, valueEnc: kept?.valueEnc ?? "" };
  });
  if (Object.keys(errors).length > 0) throw new InvalidInputError(errors);
  return stored;
}

/** A header as the admin panel sees it: a secret is only ever "configured", never its value or ciphertext. */
export type HeaderView = { name: string; secret: false; value: string } | { name: string; secret: true; configured: true };

export const viewHeaders = (stored: readonly StoredHeader[]): HeaderView[] =>
  stored.map((header) =>
    header.secret ? { name: header.name, secret: true, configured: true } : { name: header.name, secret: false, value: header.value ?? "" },
  );

/** The headers to send, secrets decrypted. Throws `DecryptError` if one cannot be read (a changed key, say). */
export function revealHeaders(botId: string, stored: readonly StoredHeader[]): Record<string, string> {
  return Object.fromEntries(
    stored.map((header) => [header.name, header.secret ? decrypt(header.valueEnc ?? "", headerAad(botId, header.name)) : (header.value ?? "")]),
  );
}

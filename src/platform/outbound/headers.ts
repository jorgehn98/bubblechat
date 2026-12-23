import { z } from "zod";

import { decrypt, encrypt } from "@/platform/crypto";
import { InvalidInputError } from "@/platform/domain";

/** A webhook header as stored: a secret keeps its ciphertext (`valueEnc`), any other its value. */
export interface StoredHeader {
  name: string;
  secret: boolean;
  value?: string;
  valueEnc?: string;
}

/** Binds a ciphertext to its owner row and header name: the owner builds it, the name arrives as written. */
export type HeaderAad = (name: string) => string;

export const MAX_HEADERS = 10;
export const MAX_HEADER_NAME_CHARS = 64;
export const MAX_HEADER_VALUE_CHARS = 1000;

// RFC 9110 token.
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
// Visible ASCII and spaces: Node refuses anything above U+00FF and a CR, LF or NUL is header injection.
const VALUE = /^[\x20-\x7e]+$/;

// What outbound refuses (framing and hop-by-hop headers, `Proxy-*`) plus what a delivery or a tool call sets itself
// (`X-BubbleChat-Test` marks a tool's test calls, TOL-D5).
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
  "x-bubblechat-test",
]);

const isReserved = (name: string) => RESERVED.has(name.toLowerCase()) || name.toLowerCase().startsWith("proxy-");

export const headerInputSchema = z.strictObject({
  name: z.string().trim().min(1, "required").max(MAX_HEADER_NAME_CHARS, "too_long").regex(TOKEN, "invalid"),
  /** Absent on a secret keeps the stored one; empty is a value that is missing. */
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
 * The headers to store: a secret with a new value is encrypted with `aad(name)` (which must lowercase the
 * name: header names are case-insensitive, so renaming `X-Token` to `x-token` keeps the secret readable), a
 * secret with `value` absent keeps the ciphertext of the stored secret of the same name (any case), and anything
 * else is `required`, an empty value included: it is a field left to be typed, not a wish to keep the old one. `missingSecret` is the code of a secret with no value and nothing to keep: a caller that
 * dropped the stored secrets on purpose passes `secrets_reentry_required`.
 */
export function toStoredHeaders(
  input: readonly HeaderInput[],
  previous: readonly StoredHeader[],
  aad: HeaderAad,
  missingSecret = "required",
): StoredHeader[] {
  const errors: Record<string, string> = {};
  const stored = input.map(({ name, value, secret }, index): StoredHeader => {
    const text = value?.trim() ?? "";
    if (text !== "" && !VALUE.test(text)) errors[`headers.${index}.value`] = "invalid";
    if (!secret) {
      if (text === "") errors[`headers.${index}.value`] ??= "required";
      return { name, secret: false, value: text };
    }
    if (text !== "") return { name, secret: true, valueEnc: errors[`headers.${index}.value`] ? "" : encrypt(text, aad(name)) };
    // No value sent: the stored secret of the same name stays as it is.
    const kept = value === undefined ? previous.find((header) => header.secret && header.name.toLowerCase() === name.toLowerCase()) : undefined;
    if (!kept?.valueEnc) errors[`headers.${index}.value`] = missingSecret;
    return { name, secret: true, valueEnc: kept?.valueEnc ?? "" };
  });
  if (Object.keys(errors).length > 0) throw new InvalidInputError(errors);
  return stored;
}

/**
 * `toStoredHeaders` for headers that travel to `url`: a secret never reaches an origin (scheme, host or port) other
 * than the one it was stored for. When the origin changes, what was stored is dropped and each secret must be typed
 * again (`secrets_reentry_required`). Secrets stored with no URL count as moved, so clearing a URL and writing another
 * one cannot carry them over. A null `url` (none, or one the caller is refusing) sends nothing and keeps what is stored.
 */
export function toStoredHeadersFor(
  url: string | null,
  input: readonly HeaderInput[],
  stored: { url: string | null; headers: readonly StoredHeader[] } | undefined,
  aad: HeaderAad,
): StoredHeader[] {
  const moved =
    url !== null &&
    stored !== undefined &&
    (stored.url === null ? stored.headers.some((header) => header.secret) : new URL(stored.url).origin !== new URL(url).origin);
  return toStoredHeaders(input, moved ? [] : (stored?.headers ?? []), aad, moved ? "secrets_reentry_required" : "required");
}

/** A header as the admin panel sees it: a secret is only ever "configured", never its value or ciphertext. */
export type HeaderView = { name: string; secret: false; value: string } | { name: string; secret: true; configured: true };

export const viewHeaders = (stored: readonly StoredHeader[]): HeaderView[] =>
  stored.map((header) =>
    header.secret ? { name: header.name, secret: true, configured: true } : { name: header.name, secret: false, value: header.value ?? "" },
  );

/** The headers to send, secrets decrypted. Throws `DecryptError` if one cannot be read (a changed key, say). */
export function revealHeaders(stored: readonly StoredHeader[], aad: HeaderAad): Record<string, string> {
  return Object.fromEntries(
    stored.map((header) => [header.name, header.secret ? decrypt(header.valueEnc ?? "", aad(header.name)) : (header.value ?? "")]),
  );
}

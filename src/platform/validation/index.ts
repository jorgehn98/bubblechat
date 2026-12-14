import { isIP } from "node:net";

import { InvalidInputError } from "@/platform/domain";

/**
 * Checks shared by cores that store values the public side renders: a colour
 * that ends up in an inline style, a URL that ends up in a link and an image
 * the server itself serves. UI code keeps its own client-side checks.
 */

const STRICT_HEX = /^#[0-9a-f]{6}$/i;

/** Strict `#rrggbb` (any case), returned lowercase; anything else, shorthand and CSS functions included, is null. */
export function parseHexColor(input: unknown): string | null {
  return typeof input === "string" && STRICT_HEX.test(input) ? input.toLowerCase() : null;
}

/** A URL shown publicly: only https, with a host and without credentials. */
export function isPublicHttpsUrl(value: string): boolean {
  const url = URL.parse(value);
  return url !== null && url.protocol === "https:" && url.hostname !== "" && url.username === "" && url.password === "";
}

// Everything ASCII except letters, digits, "-" and "."; non-ASCII passes for IDN and is checked after the URL parser has converted it.
// oxlint-disable-next-line no-control-regex
const HOST_CHARS = /^[^\u0000-\u002c\u002f\u003a-\u0040\u005b-\u0060\u007b-\u007f]+$/;
const label = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const hostname = new RegExp(`^(?=.{1,253}$)${label}(?:\\.${label})*$`);
const numericLastLabel = /\.(?:\d+|0x[0-9a-f]*)$/;

/**
 * The canonical form of a domain entry, or null if it is not one: a host name, lowercase and
 * punycode for IDN, without scheme, port, path, credentials or wildcard. `localhost` is the
 * only host without a dot; IP addresses (and spellings a URL parser reads as one) are rejected.
 */
export function normalizeDomain(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const entry = input.trim();
  if (!HOST_CHARS.test(entry)) return null;
  const host = URL.parse(`https://${entry}`)?.hostname;
  if (host === undefined || !hostname.test(host) || isIP(host) !== 0 || numericLastLabel.test(host)) return null;
  return host === "localhost" || host.includes(".") ? host : null;
}

export const MAX_IMAGE_BYTES = 256 * 1024;

export const imageTypes = ["image/png", "image/jpeg", "image/webp"] as const;
export type ImageType = (typeof imageTypes)[number];

/** The image type its first bytes declare, or null for anything else (SVG included). */
export function sniffImageType(bytes: Uint8Array): ImageType | null {
  const starts = (signature: number[], offset = 0) => signature.every((byte, i) => bytes[offset + i] === byte);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  // RIFF....WEBP
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}

/**
 * Checks an image upload: allowed type, size, and that the bytes are what the
 * declared type says. Failures are an InvalidInputError on `field`.
 */
export function validateImage(image: { bytes: Uint8Array; type: string }, field: string): { bytes: Uint8Array; type: ImageType } {
  if (!(image.bytes instanceof Uint8Array) || image.bytes.length === 0) throw new InvalidInputError({ [field]: "required" });
  if (!(imageTypes as readonly string[]).includes(image.type)) throw new InvalidInputError({ [field]: "unsupported_type" });
  if (image.bytes.length > MAX_IMAGE_BYTES) throw new InvalidInputError({ [field]: "too_large" });
  if (sniffImageType(image.bytes) !== image.type) throw new InvalidInputError({ [field]: "type_mismatch" });
  return { bytes: image.bytes, type: image.type as ImageType };
}
